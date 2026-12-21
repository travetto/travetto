import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';

import * as ts from 'typescript/ast';
import * as factory from 'typescript/ast/factory';
import * as tss from 'typescript/sync';

import { ManifestIndex, type ManifestRoot, path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';

import { ImportManager } from '../src/importer.ts';
import { SimpleResolver } from '../src/resolver/service.ts';

function buildTestManifest(workspaceDirectory: string): ManifestRoot {
  return {
    generated: Date.now(),
    workspace: { name: 'test-workspace', path: workspaceDirectory, mono: true, manager: 'npm' },
    build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
    main: { name: '@test/app', folder: 'module/app', version: '1.0.0' },
    modules: {
      '@test/app': {
        main: true,
        name: '@test/app',
        version: '1.0.0',
        workspace: true,
        production: true,
        sourceFolder: 'module/app',
        outputFolder: 'module/app/dist',
        roles: ['std'],
        parents: [],
        files: {
          src: [
            ['src/nested/consumer.ts', 'ts'],
            ['src/nested/sibling.ts', 'ts'],
            ['src/helper.ts', 'ts'],
            ['src/use.ts', 'ts']
          ]
        }
      },
      '@test/ext': {
        name: '@test/ext',
        version: '1.0.0',
        workspace: true,
        production: true,
        sourceFolder: 'module/ext',
        outputFolder: 'module/ext/dist',
        roles: ['std'],
        parents: [],
        files: {
          src: [
            ['src/shared.ts', 'ts'],
            ['src/token.ts', 'ts']
          ]
        }
      }
    }
  };
}

@Suite()
export class TransformerResolverSuite {
  @Test('Verify same-package synthesized imports use relative paths while cross-package stay bare')
  async verifySamePackageSynthesizedImportsAreRelative(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'transformer-resolver-rel-')))
    );
    const consumerFile = path.join(tempDirectory, 'module/app/src/nested/consumer.ts');
    const siblingFile = path.join(tempDirectory, 'module/app/src/nested/sibling.ts');
    const helperFile = path.join(tempDirectory, 'module/app/src/helper.ts');
    const sharedFile = path.join(tempDirectory, 'module/ext/src/shared.ts');

    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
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
      const manifestIndex = new ManifestIndex(buildTestManifest(tempDirectory));
      const resolver = new SimpleResolver(program.getProject().checker, manifestIndex, program);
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
      assert.ok(printed.includes('../helper.js'));
      assert.ok(printed.includes('./sibling.js'));
      assert.ok(printed.includes('@test/ext/src/shared.js'));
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
    const dummyFile = path.join(tempDirectory, 'module/app/src/helper.ts');
    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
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
      const manifestIndex = new ManifestIndex(buildTestManifest(tempDirectory));
      const resolver = new SimpleResolver(program.getProject().checker, manifestIndex, program);
      const externalModule = manifestIndex.getModule('@test/ext')!;

      const workspaceDistHit = resolver.getFileImport(`${externalModule.sourcePath}/dist/src/token.d.ts`);
      assert.strictEqual(workspaceDistHit?.import, '@test/ext/src/token.ts');

      const outputPathHit = resolver.getFileImport(`${externalModule.outputPath}/src/token.d.ts`);
      assert.strictEqual(outputPathHit?.import, '@test/ext/src/token.ts');

      const pnpmStoreHit = resolver.getFileImport('/repo/node_modules/.pnpm/@test+ext@1.0.0/node_modules/@test/ext/dist/src/token.d.ts');
      assert.strictEqual(pnpmStoreHit?.import, '@test/ext/src/token.ts');

      const nodeTypesHit = resolver.getFileImport('/repo/node_modules/@types/node/fs.d.ts');
      assert.strictEqual(nodeTypesHit, undefined);

      const typescriptLibHit = resolver.getFileImport('/repo/node_modules/typescript/lib/lib.esnext.d.ts');
      assert.strictEqual(typescriptLibHit, undefined);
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
    const declarationFile = path.join(tempDirectory, 'module/ext/dist/src/token.d.ts');
    const useFile = path.join(tempDirectory, 'module/app/src/use.ts');

    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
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
      const manifestIndex = new ManifestIndex(buildTestManifest(tempDirectory));
      const resolver = new SimpleResolver(program.getProject().checker, manifestIndex, program);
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
      assert.ok(updatedSourceFile);
      const printed = api.printer.printFile(updatedSourceFile);
      assert.ok(printed.includes('@test/ext/src/token.js'));
    } finally {
      snapshot?.dispose();
      api.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify test/.trv/test imports rewrite relative paths against in-place dist outputs')
  async verifyInPlaceTestRelativeImportRewritesToDist(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'transformer-resolver-inplace-')))
    );
    const helperFile = path.join(tempDirectory, 'module/app/src/helper.ts');
    const testFile = path.join(tempDirectory, 'module/app/test/alpha.ts');

    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
      await fs.promises.mkdir(path.dirname(helperFile), { recursive: true });
      await fs.promises.mkdir(path.dirname(testFile), { recursive: true });
      await fs.promises.writeFile(helperFile, 'export const helper = 1;\n', 'utf8');
      await fs.promises.writeFile(testFile, "import { helper } from '../src/helper.ts';\nexport const tested = helper;\n", 'utf8');

      snapshot = api.createSnapshot({
        createPrograms: [
          {
            rootFiles: [helperFile, testFile],
            compilerOptions: {
              module: tss.ModuleKind.ESNext,
              moduleResolution: tss.ModuleResolutionKind.Bundler,
              allowImportingTsExtensions: true
            }
          }
        ]
      });
      const program = snapshot.operation.createdPrograms![0];
      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-workspace', path: tempDirectory, mono: true, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: '@test/app', folder: 'module/app', version: '1.0.0' },
        modules: {
          '@test/app': {
            main: true,
            name: '@test/app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: 'module/app',
            outputFolder: 'module/app/dist',
            roles: ['std', 'test'],
            parents: [],
            files: {
              src: [['src/helper.ts', 'ts']],
              test: [['test/alpha.ts', 'ts', 'test']]
            }
          }
        }
      };

      const manifestIndex = new ManifestIndex(manifest);
      const resolver = new SimpleResolver(program.getProject().checker, manifestIndex, program);
      const sourceFile = program.getSourceFile(testFile)!;
      const importManager = new ImportManager(sourceFile, resolver);
      const rewritten = importManager.normalizeModuleSpecifier(factory.createStringLiteral('../src/helper.ts', ts.TokenFlags.None));
      assert.strictEqual(rewritten.text, '../../../dist/src/helper.js');
    } finally {
      snapshot?.dispose();
      api.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify DOC.tsx relative .tsx imports rewrite to dist output')
  async verifyInPlaceDocTsxImportRewritesToDist(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'transformer-resolver-doc-tsx-')))
    );
    const supportFile = path.join(tempDirectory, 'module/app/support/doc.support.tsx');
    const docFile = path.join(tempDirectory, 'module/app/DOC.tsx');

    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
      await fs.promises.mkdir(path.dirname(supportFile), { recursive: true });
      await fs.promises.writeFile(supportFile, 'export const Links = { Basic: "Basic" };\n', 'utf8');
      await fs.promises.writeFile(
        docFile,
        "import { Links } from './support/doc.support.tsx';\nexport const text = Links.Basic;\n",
        'utf8'
      );

      snapshot = api.createSnapshot({
        createPrograms: [
          {
            rootFiles: [supportFile, docFile],
            compilerOptions: {
              module: tss.ModuleKind.ESNext,
              moduleResolution: tss.ModuleResolutionKind.Bundler,
              allowImportingTsExtensions: true
            }
          }
        ]
      });
      const program = snapshot.operation.createdPrograms![0];
      const manifest: ManifestRoot = {
        generated: Date.now(),
        workspace: { name: 'test-workspace', path: tempDirectory, mono: true, manager: 'npm' },
        build: { outputFolder: 'dist', toolFolder: '.trv/tool' },
        main: { name: '@test/app', folder: 'module/app', version: '1.0.0' },
        modules: {
          '@test/app': {
            main: true,
            name: '@test/app',
            version: '1.0.0',
            workspace: true,
            production: true,
            sourceFolder: 'module/app',
            outputFolder: 'module/app/dist',
            roles: ['std', 'doc'],
            parents: [],
            files: {
              support: [['support/doc.support.tsx', 'ts', 'doc']],
              doc: [['DOC.tsx', 'ts', 'doc']]
            }
          }
        }
      };

      const manifestIndex = new ManifestIndex(manifest);
      const resolver = new SimpleResolver(program.getProject().checker, manifestIndex, program);
      const sourceFile = program.getSourceFile(docFile)!;
      const importManager = new ImportManager(sourceFile, resolver);
      const rewritten = importManager.normalizeModuleSpecifier(
        factory.createStringLiteral('./support/doc.support.tsx', ts.TokenFlags.None)
      );
      assert.strictEqual(rewritten.text, '../../dist/support/doc.support.js');
    } finally {
      snapshot?.dispose();
      api.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
