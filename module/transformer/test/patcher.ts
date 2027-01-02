import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';

import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { path } from '@travetto/manifest';
import { Suite, Test } from '@travetto/test';
import { AstPatcher } from '@travetto/transformer';

@Suite()
export class AstPatcherSuite {
  @Test('Verify patchAndTranspile emits JS and composed source map')
  async verifyPatchAndTranspileEmitsJsAndComposedSourceMap(): Promise<void> {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ast-patcher-test-'))));
    const sourceFilePath = path.join(tempDirectory, 'src', 'sample.ts');
    const sourceText = ['export class Sample {', '  compute(input: number): number {', '    return input + 1;', '  }', '}'].join('\n');

    await fs.promises.mkdir(path.dirname(sourceFilePath), { recursive: true });
    await fs.promises.writeFile(sourceFilePath, sourceText, 'utf8');

    const compilerOptions: tss.RawCompilerOptions = {
      module: tss.ModuleKind.ESNext,
      moduleResolution: tss.ModuleResolutionKind.Bundler,
      target: tss.ScriptTarget.ESNext,
      sourceMap: true,
      inlineSources: true,
      noEmit: false
    };

    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
      snapshot = api.createSnapshot({
        createPrograms: [
          {
            rootFiles: [sourceFilePath],
            compilerOptions
          }
        ]
      });
      const program = snapshot.operation.createdPrograms![0];
      const originalSourceFile = program.getSourceFile(sourceFilePath)!;
      const appendedStatement = ts.factory.createVariableStatement(
        [ts.factory.createToken(ts.SyntaxKind.ExportKeyword)],
        ts.factory.createVariableDeclarationList(
          [
            ts.factory.createVariableDeclaration(
              ts.factory.createIdentifier('marker'),
              undefined,
              undefined,
              ts.factory.createStringLiteral('patched', ts.TokenFlags.None)
            )
          ],
          ts.NodeFlags.Const
        )
      );
      const transformedSourceFile = ts.factory.updateSourceFile(
        originalSourceFile,
        [...originalSourceFile.statements, appendedStatement],
        originalSourceFile.endOfFileToken
      );

      const sourceRoot = tempDirectory.endsWith('/') ? tempDirectory : `${tempDirectory}/`;
      const result = AstPatcher.patchAndTranspile(api, originalSourceFile, transformedSourceFile, compilerOptions, {
        outputFileName: 'sample.js',
        sourceRoot,
        relativeSourcePath: 'src/sample.ts'
      });

      assert.strictEqual(result.usedFallback, false);
      assert(result.outputText.includes('return input + 1;'));
      assert.ok(
        result.outputText.includes("export const marker = 'patched';") || result.outputText.includes('export const marker = "patched";')
      );
      assert(!result.outputText.includes(': number'));
      assert.ok(result.sourceMapText);

      const parsedMap = JSON.parse(result.sourceMapText) as {
        file?: string;
        sourceRoot?: string;
        sources?: string[];
        sourcesContent?: string[];
      };
      assert.strictEqual(parsedMap.file, 'sample.js');
      assert.strictEqual(parsedMap.sourceRoot, sourceRoot);
      assert.deepStrictEqual(parsedMap.sources, ['src/sample.ts']);
      assert.deepStrictEqual(parsedMap.sourcesContent, [sourceText]);

      const outputLines = result.outputText.split('\n');
      const generatedLineIndex = outputLines.findIndex(line => line.includes('return input + 1;'));
      assert.notStrictEqual(generatedLineIndex, -1);
      const generatedColumn = outputLines[generatedLineIndex].indexOf('return input + 1;');

      const originalPosition = originalPositionFor(new TraceMap(result.sourceMapText), {
        line: generatedLineIndex + 1,
        column: generatedColumn
      });
      assert.strictEqual(originalPosition.source, path.toPosix(sourceFilePath));
      assert.strictEqual(originalPosition.line, 3);
    } finally {
      snapshot?.dispose();
      api.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify patchAndTranspile short-circuits untransformed source files')
  async verifyPatchAndTranspileShortCircuitsUntransformedFiles(): Promise<void> {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ast-patcher-test-'))));
    const sourceFilePath = path.join(tempDirectory, 'src', 'plain.ts');
    const sourceText = ['export function add(left: number, right: number): number {', '  return left + right;', '}'].join('\n');

    await fs.promises.mkdir(path.dirname(sourceFilePath), { recursive: true });
    await fs.promises.writeFile(sourceFilePath, sourceText, 'utf8');

    const compilerOptions: tss.RawCompilerOptions = {
      module: tss.ModuleKind.NodeNext,
      moduleResolution: tss.ModuleResolutionKind.NodeNext,
      target: tss.ScriptTarget.ESNext,
      sourceMap: true,
      inlineSources: true,
      noEmit: false
    };

    const api = new tss.API({ cwd: tempDirectory });
    let snapshot: ReturnType<tss.API['createSnapshot']> | undefined;

    try {
      snapshot = api.createSnapshot({
        createPrograms: [
          {
            rootFiles: [sourceFilePath],
            compilerOptions
          }
        ]
      });
      const program = snapshot.operation.createdPrograms![0];
      const originalSourceFile = program.getSourceFile(sourceFilePath)!;
      const sourceRoot = tempDirectory.endsWith('/') ? tempDirectory : `${tempDirectory}/`;

      const result = AstPatcher.patchAndTranspile(api, originalSourceFile, originalSourceFile, compilerOptions, {
        outputFileName: 'plain.js',
        sourceRoot,
        relativeSourcePath: 'src/plain.ts'
      });

      assert.strictEqual(result.usedFallback, false);
      assert(result.outputText.includes('export function add(left, right)'));
      assert(result.outputText.includes('return left + right;'));
      assert.ok(result.sourceMapText);

      const parsedMap = JSON.parse(result.sourceMapText) as {
        file?: string;
        sourceRoot?: string;
        sources?: string[];
        sourcesContent?: string[];
      };
      assert.strictEqual(parsedMap.file, 'plain.js');
      assert.strictEqual(parsedMap.sourceRoot, sourceRoot);
      assert.deepStrictEqual(parsedMap.sources, ['src/plain.ts']);
      assert.deepStrictEqual(parsedMap.sourcesContent, [sourceText]);

      const outputLines = result.outputText.split('\n');
      const generatedLineIndex = outputLines.findIndex(line => line.includes('return left + right;'));
      assert.notStrictEqual(generatedLineIndex, -1);
      const generatedColumn = outputLines[generatedLineIndex].indexOf('return left + right;');

      const originalPosition = originalPositionFor(new TraceMap(result.sourceMapText), {
        line: generatedLineIndex + 1,
        column: generatedColumn
      });
      assert.strictEqual(originalPosition.source, path.toPosix(sourceFilePath));
      assert.strictEqual(originalPosition.line, 2);
    } finally {
      snapshot?.dispose();
      api.close();
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify formatSourceMap normalizes output metadata fields')
  async verifyFormatSourceMapNormalizesFields(): Promise<void> {
    const rawMap = JSON.stringify({
      version: 3,
      file: 'wrong.js',
      sourceRoot: '/wrong/',
      sources: ['wrong/path.ts'],
      names: [],
      mappings: 'AAAA'
    });

    const formatted = AstPatcher.formatSourceMap(rawMap, {
      outputFileName: 'sample.js',
      sourceRoot: '/workspace/',
      relativeSourcePath: 'src/sample.ts'
    });

    const parsed = JSON.parse(formatted) as {
      version: number;
      file?: string;
      sourceRoot?: string;
      sources?: string[];
      mappings: string;
    };
    assert.strictEqual(parsed.version, 3);
    assert.strictEqual(parsed.file, 'sample.js');
    assert.strictEqual(parsed.sourceRoot, '/workspace/');
    assert.deepStrictEqual(parsed.sources, ['src/sample.ts']);
    assert.strictEqual(parsed.mappings, 'AAAA');

    const withoutSourceRoot = JSON.parse(
      AstPatcher.formatSourceMap(rawMap, {
        outputFileName: 'sample.js',
        relativeSourcePath: '../src/sample.ts'
      })
    ) as {
      sourceRoot?: string;
      sources?: string[];
    };
    assert.strictEqual('sourceRoot' in withoutSourceRoot, false);
    assert.deepStrictEqual(withoutSourceRoot.sources, ['../src/sample.ts']);
  }
}
