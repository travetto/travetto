import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';

import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';

import { ImportManager } from '../src/importer.ts';
import { SimpleResolver } from '../src/resolver/service.ts';

async function writePackageJson(directory: string, name: string, travetto = true): Promise<void> {
  await fs.promises.mkdir(directory, { recursive: true });
  await fs.promises.writeFile(
    path.join(directory, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', ...(travetto ? { travetto: {} } : {}) }),
    'utf8'
  );
}

@Suite()
export class TransformerResolverSuite {
  @Test('Verify same-package synthesized imports use relative paths while cross-package stay bare')
  async verifySamePackageSynthesizedImportsAreRelative(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'transformer-resolver-rel-')))
    );
    const appDirectory = path.join(tempDirectory, 'module/app');
    const extDirectory = path.join(tempDirectory, 'module/ext');
    const consumerFile = path.join(appDirectory, 'src/nested/consumer.ts');
    const siblingFile = path.join(appDirectory, 'src/nested/sibling.ts');
    const helperFile = path.join(appDirectory, 'src/helper.ts');
    const sharedFile = path.join(extDirectory, 'src/shared.ts');

    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
      await writePackageJson(appDirectory, '@test/app');
      await writePackageJson(extDirectory, '@test/ext');
      await fs.promises.mkdir(path.dirname(consumerFile), { recursive: true });
      await fs.promises.mkdir(path.dirname(sharedFile), { recursive: true });
      await fs.promises.writeFile(consumerFile, 'export const consumer = 1;\n', 'utf8');
      await fs.promises.writeFile(siblingFile, 'export const sibling = 2;\n', 'utf8');
      await fs.promises.writeFile(helperFile, 'export const helper = 3;\n', 'utf8');
      await fs.promises.writeFile(sharedFile, 'export const shared = 4;\n', 'utf8');

      snapshot = api.createSnapshot({
        createPrograms: [
          {
            rootFiles: [consumerFile, siblingFile, helperFile, sharedFile],
            compilerOptions: { module: tss.ModuleKind.ESNext, moduleResolution: tss.ModuleResolutionKind.Bundler }
          }
        ]
      });
      const program = snapshot.operation.createdPrograms![0];
      const resolver = new SimpleResolver(program.getProject().checker, program);
      const sourceFile = program.getSourceFile(consumerFile)!;
      const importManager = new ImportManager(sourceFile, resolver);

      const helperImport = importManager.importFile('@test/app/src/helper.ts');
      const siblingImport = importManager.importFile(siblingFile);
      const sharedImport = importManager.importFile('@test/ext/src/shared.ts');

      assert.strictEqual(helperImport.path, '../helper.js');
      assert.strictEqual(siblingImport.path, './sibling.js');
      assert.strictEqual(sharedImport.path, '@test/ext/src/shared.js');

      const updatedSourceFile = importManager.finalizeNewImports(sourceFile)!;
      const printed = api.printer.printFile(updatedSourceFile);
      assert(printed.includes('../helper.js'));
      assert(printed.includes('./sibling.js'));
      assert(printed.includes('@test/ext/src/shared.js'));
    } finally {
      snapshot?.dispose();
      api.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify compiled .d.ts paths map back to canonical package imports while ambient .d.ts files return undefined')
  async verifyCompiledDeclarationMapsBackToPackageImport(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'transformer-resolver-dts-')))
    );
    const appDirectory = path.join(tempDirectory, 'module/app');
    const extDirectory = path.join(tempDirectory, 'module/ext');
    const dummyFile = path.join(appDirectory, 'src/helper.ts');
    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
      await writePackageJson(appDirectory, '@test/app');
      await writePackageJson(extDirectory, '@test/ext');
      await fs.promises.mkdir(path.dirname(dummyFile), { recursive: true });
      await fs.promises.writeFile(dummyFile, 'export const helper = 1;\n', 'utf8');

      snapshot = api.createSnapshot({
        createPrograms: [
          {
            rootFiles: [dummyFile],
            compilerOptions: { module: tss.ModuleKind.ESNext, moduleResolution: tss.ModuleResolutionKind.Bundler }
          }
        ]
      });
      const program = snapshot.operation.createdPrograms![0];
      const resolver = new SimpleResolver(program.getProject().checker, program);

      const workspaceDistHit = resolver.getFileImport(`${extDirectory}/dist/src/token.d.ts`);
      assert.strictEqual(workspaceDistHit?.import, '@test/ext/src/token.ts');

      const pnpmStoreHit = resolver.getFileImport('/repo/node_modules/.pnpm/@test+ext@1.0.0/node_modules/@test/ext/dist/src/token.d.ts');
      assert.strictEqual(pnpmStoreHit?.import, '@test/ext/src/token.ts');

      const nodeTypesHit = resolver.getFileImport('/repo/node_modules/@types/node/fs.d.ts');
      assert.strictEqual(nodeTypesHit, undefined);

      const typescriptLibHit = resolver.getFileImport('/repo/node_modules/typescript/lib/lib.esnext.d.ts');
      assert.strictEqual(typescriptLibHit, undefined);

      const thirdPartyDirectory = path.join(tempDirectory, 'node_modules/some-sdk');
      await writePackageJson(thirdPartyDirectory, 'some-sdk', false);
      assert.strictEqual(resolver.getFileImport(`${thirdPartyDirectory}/dist/index.d.ts`), undefined);
    } finally {
      snapshot?.dispose();
      api.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify @concrete type resolved from compiled .d.ts produces package .js import')
  async verifyConcreteTypeFromCompiledDtsResolvesAndImports(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'transformer-resolver-concrete-')))
    );
    const appDirectory = path.join(tempDirectory, 'module/app');
    const extDirectory = path.join(tempDirectory, 'module/ext');
    const declarationFile = path.join(extDirectory, 'dist/src/token.d.ts');
    const useFile = path.join(appDirectory, 'src/use.ts');

    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
      await writePackageJson(appDirectory, '@test/app');
      await writePackageJson(extDirectory, '@test/ext');
      await fs.promises.mkdir(path.dirname(declarationFile), { recursive: true });
      await fs.promises.mkdir(path.dirname(useFile), { recursive: true });
      await fs.promises.writeFile(declarationFile, '/** @concrete */\nexport interface CustomToken {\n  value: string;\n}\n', 'utf8');
      await fs.promises.writeFile(
        useFile,
        "import type { CustomToken } from '../../ext/dist/src/token.d.ts';\nexport class UseModel {\n  token: CustomToken;\n}\n",
        'utf8'
      );

      snapshot = api.createSnapshot({
        createPrograms: [
          {
            rootFiles: [useFile],
            compilerOptions: {
              module: tss.ModuleKind.ESNext,
              moduleResolution: tss.ModuleResolutionKind.Bundler,
              allowImportingTsExtensions: true
            }
          }
        ]
      });
      const program = snapshot.operation.createdPrograms![0];
      const resolver = new SimpleResolver(program.getProject().checker, program);
      const sourceFile = program.getSourceFile(useFile)!;
      const importManager = new ImportManager(sourceFile, resolver);

      const classDeclaration = sourceFile.statements.find(ts.isClassDeclaration)!;
      const propertyDeclaration = classDeclaration.members.find(ts.isPropertyDeclaration)!;

      const resolvedType = resolver.resolveType(propertyDeclaration, '@test/app/src/use.ts');
      assert.strictEqual(resolvedType.key, 'managed');
      assert.strictEqual(resolvedType.name, 'CustomToken$Concrete');
      assert.strictEqual(resolvedType.importName, '@test/ext/src/token.ts');

      importManager.importFromResolved(resolvedType);
      const updatedSourceFile = importManager.finalizeNewImports(sourceFile)!;
      assert(updatedSourceFile);
      const printed = api.printer.printFile(updatedSourceFile);
      assert(printed.includes('@test/ext/src/token.js'));
    } finally {
      snapshot?.dispose();
      api.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
