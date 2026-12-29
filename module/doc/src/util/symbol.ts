import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { RuntimeIndex } from '@travetto/runtime';

const DOC_ROOT = path.dirname(fileURLToPath(new URL('../..', import.meta.url)));
const IMPORT_PATTERN = /import\s+(?:type\s+)?(?:\{([^}]+)\}|([A-Za-z_$][\w$]*))\s+from\s+['"]([^'"]+)['"]/g;
const EXPORT_NAMED_PATTERN = /export\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g;
const EXPORT_ALL_PATTERN = /export\s+\*\s+from\s+['"]([^'"]+)['"]/g;
const STACK_FILE_PATTERN = /\(([^():]+):\d+:\d+\)|^\s*at\s+([^():]+):\d+:\d+/;

function matchNamedSpecifier(specifiers: string, target: string): string | undefined {
  for (const part of specifiers.split(',')) {
    const [originalName, alias] = part
      .trim()
      .replace(/^type\s+/, '')
      .split(/\s+as\s+/);
    if (originalName?.trim() === target || alias?.trim() === target) {
      return originalName.trim();
    }
  }
  return undefined;
}

function resolveModuleFile(specifier: string, fromFile: string): string | undefined {
  const candidate = specifier.startsWith('.')
    ? path.resolve(path.dirname(fromFile), specifier)
    : (RuntimeIndex.getFromImport(specifier)?.sourceFilePath ??
      (RuntimeIndex.getModule(specifier) ? path.resolve(RuntimeIndex.getModule(specifier)!.sourcePath, 'index.ts') : undefined));
  return candidate && existsSync(candidate) ? candidate : undefined;
}

/**
 * Static symbol-to-source-file resolution for documentation links
 */
export class DocSymbolUtil {
  static #cache = new Map<string, string | undefined>();

  static #findExportedSymbol(file: string, symbolName: string, visited: Set<string>): string | undefined {
    if (visited.has(file) || !existsSync(file)) {
      return undefined;
    }
    visited.add(file);
    const content = readFileSync(file, 'utf8');
    const declarationPattern = new RegExp(
      `^\\s*export\\s+(?:declare\\s+)?(?:abstract\\s+)?(?:class|function|interface|type|const)\\s+${RegExp.escape(symbolName)}\\b`,
      'm'
    );
    if (declarationPattern.test(content)) {
      return file;
    }

    for (const [, specifiers, source] of content.matchAll(EXPORT_NAMED_PATTERN)) {
      const matched = matchNamedSpecifier(specifiers, symbolName);
      const targetFile = matched ? resolveModuleFile(source, file) : undefined;
      const found = targetFile ? this.#findExportedSymbol(targetFile, matched!, visited) : undefined;
      if (found) {
        return found;
      }
    }

    for (const [, source] of content.matchAll(EXPORT_ALL_PATTERN)) {
      const targetFile = resolveModuleFile(source, file);
      const found = targetFile ? this.#findExportedSymbol(targetFile, symbolName, visited) : undefined;
      if (found) {
        return found;
      }
    }
    return undefined;
  }

  static #resolveInFile(entryFile: string, symbolName: string, visited: Set<string>): string | undefined {
    if (visited.has(entryFile) || !existsSync(entryFile)) {
      return undefined;
    }
    visited.add(entryFile);

    const content = readFileSync(entryFile, 'utf8');
    const supportFiles: string[] = [];

    for (const [, named, defaultImport, source] of content.matchAll(IMPORT_PATTERN)) {
      const targetFile = resolveModuleFile(source, entryFile);
      if (!targetFile) {
        continue;
      }
      if (source.includes('doc.support')) {
        supportFiles.push(targetFile);
      }
      if (defaultImport === symbolName) {
        return targetFile;
      }
      const matched = named ? matchNamedSpecifier(named, symbolName) : undefined;
      const found = matched ? this.#findExportedSymbol(targetFile, matched, new Set()) : undefined;
      if (found) {
        return found;
      }
    }

    for (const supportFile of supportFiles) {
      const found = this.#resolveInFile(supportFile, symbolName, visited);
      if (found) {
        return found;
      }
    }
    return undefined;
  }

  /**
   * Resolve the source file defining a symbol imported by a documentation file
   */
  static resolveSymbolFile(entryFile: string, symbolName: string): string | undefined {
    return this.#cache.getOrInsertComputed(`${entryFile}#${symbolName}`, () => {
      const found = this.#resolveInFile(entryFile, symbolName, new Set());
      if (found || !symbolName.startsWith('$')) {
        return found;
      }
      return this.#resolveInFile(entryFile, symbolName.slice(1), new Set());
    });
  }

  /**
   * Resolve the source file defining a symbol by walking the call stack for the closest caller outside @travetto/doc
   */
  static resolveSymbolFromStack(symbolName: string): string | undefined {
    const seen = new Set<string>();
    for (const line of (new Error().stack ?? '').split('\n')) {
      const match = STACK_FILE_PATTERN.exec(line);
      const raw = match?.[1] ?? match?.[2];
      if (!raw || raw.startsWith('node:')) {
        continue;
      }
      const filePath = raw.startsWith('file://') ? fileURLToPath(raw) : raw;
      if (filePath.startsWith(DOC_ROOT) || seen.has(filePath)) {
        continue;
      }
      seen.add(filePath);
      const sourceFile = RuntimeIndex.getFromSource(filePath)?.sourceFilePath ?? filePath;
      const found = this.resolveSymbolFile(sourceFile, symbolName);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
}
