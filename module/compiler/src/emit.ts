import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { ManifestModuleUtil, path } from '@travetto/manifest';
import { AstPatcher, type SourceMapMetadata } from '@travetto/transformer';

import type { CompilerDiagnosticItem, CompilerWatchOptions } from './types.ts';
import { CompilerUtil } from './util.ts';

export interface EmitOutputEntry {
  outputLocation: string;
  text: string;
  isDeclaration: boolean;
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

const IGNORED_DIAGNOSTIC_PREFIXES = [
  'Could not find a declaration file for module',
  "Cannot find module '@travetto",
  "This JSX tag requires the module path '@travetto",
  "JSX element implicitly has type 'any'"
];

const IGNORED_DIAGNOSTIC_SUBSTRINGS = ["is not under 'rootDir'", "does not exist on type 'EnvDataCombinedType'"];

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
   * Filter raw TS 7.1 diagnostics down to actionable errors
   */
  static filterDiagnostics(rawDiagnostics: readonly tss.Diagnostic[]): tss.Diagnostic[] {
    const filtered: tss.Diagnostic[] = [];
    for (const diagnostic of rawDiagnostics) {
      if (diagnostic.category !== tss.DiagnosticCategory.Error) {
        continue;
      }
      const message = tss.flattenDiagnosticMessage(diagnostic, '\n');
      if (
        IGNORED_DIAGNOSTIC_SUBSTRINGS.some(fragment => message.includes(fragment)) ||
        IGNORED_DIAGNOSTIC_PREFIXES.some(prefix => message.startsWith(prefix))
      ) {
        continue;
      }
      filtered.push(diagnostic);
    }
    return filtered;
  }

  /**
   * Filter and format TS 7.1 diagnostics into compiler diagnostic items
   */
  static formatDiagnostics(rawDiagnostics: readonly tss.Diagnostic[]): CompilerDiagnosticItem[] {
    const diagnostics: CompilerDiagnosticItem[] = [];
    for (const diagnostic of this.filterDiagnostics(rawDiagnostics)) {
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
   * Emit declarations, JS + source maps (native or AST-patched), and formatted diagnostics for one source file
   */
  static emitSourceFile(options: EmitSourceOptions): { outputs: EmitOutputEntry[]; diagnostics: CompilerDiagnosticItem[] } {
    const { api, program, sourceFile, transformed, compilerOptions, outputFile, workspacePath, checkOnly } = options;
    const sourcePath = sourceFile.fileName;

    if (checkOnly) {
      const [semantic, syntactic] = api.batch(
        program.getSemanticDiagnostics.gen(sourcePath),
        program.getSyntacticDiagnostics.gen(sourcePath)
      );
      return {
        outputs: [],
        diagnostics: this.formatDiagnostics([...semantic, ...syntactic])
      };
    }

    const [declEmit, semantic, syntactic, declaration] = api.batch(
      program.getDeclarationEmit.gen([sourcePath]),
      program.getSemanticDiagnostics.gen(sourcePath),
      program.getSyntacticDiagnostics.gen(sourcePath),
      program.getDeclarationDiagnostics.gen(sourcePath)
    );

    const resolvePath = (emittedPath: string): { outputLocation: string } => CompilerUtil.resolveEmittedFilePath(outputFile, emittedPath);

    const outputs: EmitOutputEntry[] = [];
    for (const [emittedPath, emittedFile] of declEmit.outputFiles.entries()) {
      const resolved = resolvePath(emittedPath);
      outputs.push({ ...resolved, text: emittedFile.text, isDeclaration: true });
    }

    const buildMapMetadata = (outputLocation: string): SourceMapMetadata => ({
      outputFileName: path.basename(outputLocation),
      sourceRoot: workspacePath.endsWith('/') ? workspacePath : `${workspacePath}/`,
      relativeSourcePath: path.toPosix(path.relative(workspacePath, sourcePath))
    });

    if (transformed === sourceFile) {
      const jsEmit = program.getJavaScriptEmit([sourcePath]);
      for (const [emittedPath, emittedFile] of jsEmit.outputFiles.entries()) {
        const resolved = resolvePath(emittedPath);
        const text = emittedPath.endsWith(ManifestModuleUtil.MAP_EXT)
          ? AstPatcher.formatSourceMap(emittedFile.text, buildMapMetadata(resolved.outputLocation))
          : emittedFile.text;
        outputs.push({ ...resolved, text, isDeclaration: false });
      }
    } else {
      const resolved = resolvePath(outputFile);
      const patched = AstPatcher.patchAndTranspile(
        api,
        sourceFile,
        transformed,
        compilerOptions,
        buildMapMetadata(resolved.outputLocation)
      );
      let outputText = patched.outputText;
      if (patched.sourceMapText) {
        const mapFileName = `${path.basename(resolved.outputLocation)}${ManifestModuleUtil.MAP_EXT}`;
        outputs.push({
          outputLocation: `${resolved.outputLocation}${ManifestModuleUtil.MAP_EXT}`,
          text: patched.sourceMapText,
          isDeclaration: false
        });
        outputText = this.attachSourceMappingUrl(outputText, mapFileName);
      }
      outputs.push({ ...resolved, text: outputText, isDeclaration: false });
    }

    return {
      outputs,
      diagnostics: this.formatDiagnostics([...semantic, ...syntactic, ...declaration])
    };
  }
}
