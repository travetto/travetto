import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { ManifestModuleUtil, path } from '@travetto/manifest';

import { AstPatcher } from './patcher.ts';
import type { CompilerDiagnosticItem } from './types.ts';
import { CompilerUtil, type SourceMapMetadata } from './util.ts';

export interface EmitOutputEntry {
  outputLocation: string;
  typingsLocation?: string;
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
  moduleFile: string;
  outputPath: string;
  typingsPath: string;
  workspacePath: string;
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
   * Rewrite JSX runtime specifiers to resolved `.js` extension
   */
  static rewriteJsxRuntime(text: string): string {
    return text.replace(/(support\/|\.\/)jsx-runtime(?:\.ts)?"/g, '$1jsx-runtime.js"');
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
      const line = diagnostic.startPosition ? diagnostic.startPosition.line + 1 : 1;
      const column = diagnostic.startPosition ? diagnostic.startPosition.character + 1 : 1;
      diagnostics.push({ line, column, message });
    }
    return diagnostics;
  }

  /**
   * Emit declarations, JS + source maps (native or AST-patched), and formatted diagnostics for one source file
   */
  static emitSourceFile(options: EmitSourceOptions): { outputs: EmitOutputEntry[]; diagnostics: CompilerDiagnosticItem[] } {
    const { api, program, sourceFile, transformed, compilerOptions, outputFile, moduleFile, outputPath, typingsPath, workspacePath } =
      options;
    const sourcePath = sourceFile.fileName;

    const [declEmit, semantic, syntactic, declaration] = api.batch(
      program.getDeclarationEmit.gen([sourcePath]),
      program.getSemanticDiagnostics.gen(sourcePath),
      program.getSyntacticDiagnostics.gen(sourcePath),
      program.getDeclarationDiagnostics.gen(sourcePath)
    );

    const resolvePath = (emittedPath: string): { outputLocation: string; typingsLocation?: string } =>
      CompilerUtil.resolveEmittedFilePath(outputFile, emittedPath, { moduleFile, outputPath, typingsPath });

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
          ? CompilerUtil.formatSourceMap(emittedFile.text, buildMapMetadata(resolved.outputLocation))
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
