import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { ManifestExtensionUtil, path } from '@travetto/manifest';
import { AstPatcher, type SourceMapMetadata } from '@travetto/transformer';

import type { CompilerDiagnosticItem, CompilerWatchOptions } from './types.ts';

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
   * Determine whether diagnostic output should use ANSI color following Node's FORCE_COLOR / NO_COLOR rules
   */
  static shouldUseColor(env: NodeJS.ProcessEnv = process.env, isTTY = !!process.stdout.isTTY): boolean {
    const forceColor = env.FORCE_COLOR;
    if (forceColor !== undefined) {
      return forceColor !== '0' && forceColor.toLowerCase() !== 'false';
    }
    if (env.NO_COLOR || env.NODE_DISABLE_COLORS === '1') {
      return false;
    }
    return isTTY;
  }

  /**
   * Format compiler diagnostics for terminal display matching tsc output
   */
  static formatDiagnosticsForDisplay(
    diagnostics: readonly CompilerDiagnosticItem[],
    host: tss.FormatDiagnosticsHost,
    useColor = this.shouldUseColor()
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
    const { api, program, sourceFile, transformed, compilerOptions, outputFile, checkOnly } = options;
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

    const shouldEmitDeclarations = !!(compilerOptions.declaration || compilerOptions.composite);
    const shouldEmitJavaScript = !compilerOptions.emitDeclarationOnly;
    const isUntransformed = transformed === sourceFile;

    const batchOperations = [
      program.getSemanticDiagnostics.gen(sourcePath),
      program.getSyntacticDiagnostics.gen(sourcePath),
      ...(shouldEmitDeclarations ? [program.getDeclarationEmit.gen([sourcePath]), program.getDeclarationDiagnostics.gen(sourcePath)] : []),
      ...(shouldEmitJavaScript && isUntransformed ? [program.getJavaScriptEmit.gen([sourcePath])] : [])
    ];
    const batchResults = api.batch(...batchOperations);
    let cursor = 0;
    const semantic = batchResults[cursor++] as readonly tss.Diagnostic[];
    const syntactic = batchResults[cursor++] as readonly tss.Diagnostic[];
    const declEmit = shouldEmitDeclarations ? (batchResults[cursor++] as ReturnType<tss.Program['getDeclarationEmit']>) : undefined;
    const declaration = shouldEmitDeclarations ? (batchResults[cursor++] as readonly tss.Diagnostic[]) : [];
    const jsEmit =
      shouldEmitJavaScript && isUntransformed ? (batchResults[cursor++] as ReturnType<tss.Program['getJavaScriptEmit']>) : undefined;

    const resolvePath = (emittedPath: string): string => ManifestExtensionUtil.resolveEmittedFilePath(outputFile, emittedPath);
    const buildMapMetadata = (targetOutputLocation: string): SourceMapMetadata => ({
      outputFileName: path.basename(targetOutputLocation),
      relativeSourcePath: path.relative(path.dirname(targetOutputLocation), sourcePath)
    });

    const outputs: EmitOutputEntry[] = [];
    if (declEmit) {
      const declarationLocation = ManifestExtensionUtil.withExtension(resolvePath(outputFile), 'types');
      for (const [emittedPath, emittedFile] of declEmit.outputFiles.entries()) {
        const outputLocation = resolvePath(emittedPath);
        const isMap = !!ManifestExtensionUtil.getExtensionMetadata(emittedPath)?.isMap;
        outputs.push({
          outputLocation,
          text: isMap ? AstPatcher.formatSourceMap(emittedFile.text, buildMapMetadata(declarationLocation)) : emittedFile.text
        });
      }
    }

    if (shouldEmitJavaScript) {
      const outputLocation = resolvePath(outputFile);
      if (jsEmit) {
        for (const [emittedPath, emittedFile] of jsEmit.outputFiles.entries()) {
          const targetLocation = resolvePath(emittedPath);
          const isMap = !!ManifestExtensionUtil.getExtensionMetadata(emittedPath)?.isMap;
          outputs.push({
            outputLocation: targetLocation,
            text: isMap ? AstPatcher.formatSourceMap(emittedFile.text, buildMapMetadata(outputLocation)) : emittedFile.text
          });
        }
      } else {
        const patched = AstPatcher.patchAndTranspile(api, sourceFile, transformed, compilerOptions, buildMapMetadata(outputLocation));
        let outputText = patched.outputText;
        if (patched.sourceMapText) {
          const mapOutputLocation = ManifestExtensionUtil.withExtension(outputLocation, 'outputMap');
          outputs.push({
            outputLocation: mapOutputLocation,
            text: patched.sourceMapText
          });
          outputText = this.attachSourceMappingUrl(outputText, path.basename(mapOutputLocation));
        }
        outputs.push({ outputLocation, text: outputText });
      }
    }

    return {
      outputs,
      diagnostics: this.formatDiagnostics([...semantic, ...syntactic, ...declaration])
    };
  }
}
