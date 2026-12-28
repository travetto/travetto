import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { ManifestModuleUtil, path } from '@travetto/manifest';
import { AstPatcher, type SourceMapMetadata } from '@travetto/transformer';

import type { CompilerDiagnosticItem, CompilerWatchOptions } from './types.ts';
import { CompilerUtil } from './util.ts';

export interface EmitOutputEntry {
  outputLocation: string;
  text: string;
}

export interface EmitSourceOptions {
  api: tss.API;
  program: tss.Program;
  sourceFile: ts.SourceFile;
  transformed: ts.SourceFile;
  compilerOptions: tss.RawCompilerOptions;
  outputFile: string;
  workspacePath: string;
  checkOnly?: boolean;
}

const TRAILING_SOURCE_MAP_PATTERN = /^\/\/# sourceMappingURL=[^\r\n]*(?=\s*$)/m;

/**
 * Stateless TypeScript 7.1 emit, source map, and diagnostic helpers
 */
export class CompilerEmitUtil {
  /**
   * Resolve tsc-compatible exit code from compilation outcome
   */
  static resolveExitCode(options: { hasErrors: boolean; noEmit: boolean; noEmitOnError: boolean }): number {
    if (!options.hasErrors) {
      return 0;
    }
    return options.noEmit || options.noEmitOnError ? 1 : 2;
  }

  /**
   * Normalize tsconfig watchOptions excludeDirectories and excludeFiles into watcher ignore globs
   */
  static normalizeWatchIgnores(watchOptions?: CompilerWatchOptions): string[] {
    if (!watchOptions) {
      return [];
    }
    const ignores: string[] = [];
    for (const directory of watchOptions.excludeDirectories ?? []) {
      const normalized = directory.replaceAll('\\', '/').replace(/\/+$/, '');
      if (!normalized) {
        continue;
      }
      ignores.push(normalized);
      if (!normalized.endsWith('/**')) {
        ignores.push(`${normalized}/**`);
      }
    }
    for (const file of watchOptions.excludeFiles ?? []) {
      const normalized = file.replaceAll('\\', '/');
      if (normalized) {
        ignores.push(normalized);
      }
    }
    return ignores;
  }

  /**
   * Attach or replace trailing sourceMappingURL directive in emitted JS
   */
  static attachSourceMappingUrl(outputText: string, mapFileName: string): string {
    const directive = `//# sourceMappingURL=${mapFileName}`;
    return TRAILING_SOURCE_MAP_PATTERN.test(outputText)
      ? outputText.replace(TRAILING_SOURCE_MAP_PATTERN, directive)
      : `${outputText}\n${directive}`;
  }

  /**
   * Extract top-level import/export module specifiers from a parsed SourceFile
   */
  static extractModuleSpecifiers(sourceFile: ts.SourceFile): { specifier: ts.StringLiteral; isExport: boolean }[] {
    const items: { specifier: ts.StringLiteral; isExport: boolean }[] = [];
    for (const statement of sourceFile.statements) {
      if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
        const specifier = statement.moduleSpecifier;
        if (specifier && ts.isStringLiteral(specifier)) {
          items.push({ specifier, isExport: ts.isExportDeclaration(statement) });
        }
      }
    }
    return items;
  }

  /**
   * Filter and format TS 7.1 diagnostics into compiler diagnostic items
   */
  static formatDiagnostics(rawDiagnostics: readonly tss.Diagnostic[]): CompilerDiagnosticItem[] {
    const diagnostics: CompilerDiagnosticItem[] = [];
    for (const diagnostic of rawDiagnostics.filter(diagnostic => diagnostic.category === tss.DiagnosticCategory.Error)) {
      const message = tss.flattenDiagnosticMessage(diagnostic, '\n');
      const line = diagnostic.startPosition ? diagnostic.startPosition.line + 1 : 1;
      const column = diagnostic.startPosition ? diagnostic.startPosition.character + 1 : 1;
      diagnostics.push({ line, column, message, code: diagnostic.code, raw: diagnostic });
    }
    return diagnostics;
  }

  /**
   * Format compiler diagnostics for terminal display matching tsc output
   */
  static formatDiagnosticsForDisplay(
    diagnostics: readonly CompilerDiagnosticItem[],
    host: tss.FormatDiagnosticsHost,
    useColor = !!process.stdout.isTTY
  ): string {
    const rawDiagnostics: tss.Diagnostic[] = [];
    const fallbackLines: string[] = [];
    for (const diagnostic of diagnostics) {
      if (diagnostic.raw) {
        rawDiagnostics.push(diagnostic.raw);
      } else {
        fallbackLines.push(diagnostic.message);
      }
    }
    const parts: string[] = [];
    if (rawDiagnostics.length) {
      parts.push(useColor ? tss.formatDiagnosticsWithColorAndContext(rawDiagnostics, host) : tss.formatDiagnostics(rawDiagnostics, host));
    }
    if (fallbackLines.length) {
      parts.push(fallbackLines.join('\n'));
    }
    return parts.join('');
  }

  /**
   * Collect filtered syntactic and semantic diagnostics across the entire program
   */
  static collectProgramDiagnostics(api: tss.API, program: tss.Program): CompilerDiagnosticItem[] {
    const [syntactic, semantic] = api.batch(program.getSyntacticDiagnostics.gen(), program.getSemanticDiagnostics.gen());
    return this.formatDiagnostics([...syntactic, ...semantic]);
  }

  /**
   * Emit declarations, JS + source maps, and formatted diagnostics for a batch of source files
   */
  static emitSourceFiles(options: {
    api: tss.API;
    program: tss.Program;
    compilerOptions: tss.RawCompilerOptions;
    workspacePath: string;
    items: readonly { sourceFile: ts.SourceFile; transformed: ts.SourceFile; outputFile: string }[];
    checkOnly?: boolean;
  }): Map<string, { outputs: EmitOutputEntry[]; diagnostics: CompilerDiagnosticItem[] }> {
    const { api, program, compilerOptions, workspacePath, items, checkOnly } = options;
    const results = new Map<string, { outputs: EmitOutputEntry[]; diagnostics: CompilerDiagnosticItem[] }>();
    if (!items.length) {
      return results;
    }

    const sourcePaths = items.map(item => item.sourceFile.fileName);
    const sourceRoot = workspacePath.endsWith('/') ? workspacePath : `${workspacePath}/`;

    if (checkOnly) {
      const batchCalls = items.flatMap(item => [
        program.getSemanticDiagnostics.gen(item.sourceFile.fileName),
        program.getSyntacticDiagnostics.gen(item.sourceFile.fileName)
      ]);
      const batchResults = api.batch(...batchCalls) as tss.Diagnostic[][];
      for (let i = 0; i < items.length; i += 1) {
        const semantic = batchResults[i * 2];
        const syntactic = batchResults[i * 2 + 1];
        results.set(items[i].sourceFile.fileName, {
          outputs: [],
          diagnostics: this.formatDiagnostics([...semantic, ...syntactic])
        });
      }
      return results;
    }

    // Batch declarations + all diagnostics for the entire tier in one RPC round-trip
    const declAndDiagnosticCalls = [
      program.getDeclarationEmit.gen(sourcePaths),
      ...items.flatMap(item => [
        program.getSemanticDiagnostics.gen(item.sourceFile.fileName),
        program.getSyntacticDiagnostics.gen(item.sourceFile.fileName),
        program.getDeclarationDiagnostics.gen(item.sourceFile.fileName)
      ])
    ];
    const [declEmit, ...diagnosticSlices] = api.batch(...declAndDiagnosticCalls) as [
      ReturnType<tss.Program['getDeclarationEmit']>,
      ...tss.Diagnostic[][]
    ];

    // Index emitted declarations by their path relative to outDir (without .d.ts / .d.ts.map)
    const outDir = path.toPosix(compilerOptions.outDir ? path.resolve(workspacePath, compilerOptions.outDir) : workspacePath);
    const declByRelative = new Map<string, { emittedPath: string; text: string }[]>();
    for (const [emittedPath, emittedFile] of declEmit.outputFiles.entries()) {
      const normalized = path.toPosix(emittedPath);
      const withoutMap = normalized.endsWith(ManifestModuleUtil.MAP_EXT) ? normalized.slice(0, -ManifestModuleUtil.MAP_EXT.length) : normalized;
      const relativeBase = ManifestModuleUtil.withoutOutputExtension(path.relative(outDir, withoutMap));
      declByRelative.getOrInsert(relativeBase, []).push({ emittedPath, text: emittedFile.text });
    }

    // Prepare patches for all files, then batch transpileModule in a single RPC round-trip
    const preparedItems = items.map(item => {
      const sourcePath = item.sourceFile.fileName;
      const resolved = CompilerUtil.resolveEmittedFilePath(item.outputFile, item.outputFile);
      const metadata: SourceMapMetadata = {
        outputFileName: path.basename(resolved.outputLocation),
        sourceRoot,
        relativeSourcePath: path.relative(workspacePath, sourcePath)
      };
      const prepared = AstPatcher.prepare(api, item.sourceFile, item.transformed, metadata);
      return { item, resolved, metadata, prepared };
    });

    const transpiledResults = api.batch(
      ...preparedItems.map(({ item, prepared }) =>
        api.transpileModule.gen(prepared.patchedCode, {
          fileName: item.sourceFile.fileName,
          compilerOptions
        })
      )
    ) as tss.TranspileOutput[];

    for (let i = 0; i < preparedItems.length; i += 1) {
      const { item, resolved, metadata, prepared } = preparedItems[i];
      const sourcePath = item.sourceFile.fileName;
      const resolvePath = (emittedPath: string): { outputLocation: string } => CompilerUtil.resolveEmittedFilePath(item.outputFile, emittedPath);
      const outputs: EmitOutputEntry[] = [];

      if (preparedItems.length === 1) {
        for (const [emittedPath, emittedFile] of declEmit.outputFiles.entries()) {
          outputs.push({ ...resolvePath(emittedPath), text: emittedFile.text });
        }
      } else {
        const relativeSource = ManifestModuleUtil.withoutSourceExtension(path.relative(workspacePath, sourcePath));
        for (const decl of declByRelative.get(relativeSource) ?? []) {
          outputs.push({ ...resolvePath(decl.emittedPath), text: decl.text });
        }
      }

      const composed = AstPatcher.compose(transpiledResults[i], item.sourceFile, compilerOptions, metadata, prepared);
      let outputText = composed.outputText;
      if (composed.sourceMapText) {
        const mapFileName = `${path.basename(resolved.outputLocation)}${ManifestModuleUtil.MAP_EXT}`;
        outputs.push({
          outputLocation: `${resolved.outputLocation}${ManifestModuleUtil.MAP_EXT}`,
          text: composed.sourceMapText
        });
        outputText = this.attachSourceMappingUrl(outputText, mapFileName);
      }
      outputs.push({ ...resolved, text: outputText });

      const semantic = diagnosticSlices[i * 3];
      const syntactic = diagnosticSlices[i * 3 + 1];
      const declaration = diagnosticSlices[i * 3 + 2];

      results.set(sourcePath, {
        outputs,
        diagnostics: this.formatDiagnostics([...semantic, ...syntactic, ...declaration])
      });
    }

    return results;
  }

  /**
   * Emit declarations, JS + source maps (native or AST-patched), and formatted diagnostics for one source file
   */
  static emitSourceFile(options: EmitSourceOptions): { outputs: EmitOutputEntry[]; diagnostics: CompilerDiagnosticItem[] } {
    const { api, program, sourceFile, transformed, compilerOptions, outputFile, workspacePath, checkOnly } = options;
    const results = this.emitSourceFiles({
      api,
      program,
      compilerOptions,
      workspacePath,
      items: [{ sourceFile, transformed, outputFile }],
      checkOnly
    });
    return results.get(sourceFile.fileName) ?? { outputs: [], diagnostics: [] };
  }
}
