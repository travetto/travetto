import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { type ManifestModuleFileType, ManifestModuleUtil, PackageUtil } from '@travetto/manifest';
import { Runtime, RuntimeError, RuntimeIndex } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';

import type { CodeSourceInput } from './types.ts';

const ESLINT_PATTERN = /\s{0,10}\/\/ eslint.{0,300}$/g;
const ENV_KEY = /Env.([^.]{1,100})[.]key/g;

const MOD_FILE_TO_LANG: Record<ManifestModuleFileType, string | undefined> = {
  ts: 'typescript',
  js: 'javascript',
  md: 'markdown',
  json: 'json',
  typings: 'typescript',
  'package-json': 'json',
  fixture: undefined,
  unknown: undefined
};

const EXT_TO_LANG: Record<string, string> = {
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.sh': 'bash'
};

type SourceOutput = { content: string; language: string; file: string };
type SnippetOutput = { file: string; startIdx: number; lines: string[]; language: string };

/**
 * Standard file utilities
 */
export class DocFileUtil {
  static #decCache: Record<string, boolean> = {};
  static #symbolCache = new Map<string, string | undefined>();

  static #resolveModuleFile(specifier: string, fromFile: string): string | undefined {
    if (specifier.startsWith('.')) {
      const resolved = path.resolve(path.dirname(fromFile), specifier);
      return existsSync(resolved) ? resolved : undefined;
    }
    const direct = RuntimeIndex.getFromImport(specifier)?.sourceFilePath;
    if (direct && existsSync(direct)) {
      return direct;
    }
    const mod = RuntimeIndex.getModule(specifier);
    if (mod) {
      const indexFile = path.resolve(mod.sourcePath, 'index.ts');
      if (existsSync(indexFile)) {
        return indexFile;
      }
    }
    return undefined;
  }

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

    // Check explicit named re-exports: export (type)? { a, b as c } from '...'
    for (const match of content.matchAll(/export\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g)) {
      const [, specifiers, source] = match;
      for (const part of specifiers.split(',')) {
        const trimmed = part.trim().replace(/^type\s+/, '');
        const [origName, alias] = trimmed.split(/\s+as\s+/);
        if ((alias ?? origName)?.trim() === symbolName) {
          const targetFile = this.#resolveModuleFile(source, file);
          if (targetFile) {
            const found = this.#findExportedSymbol(targetFile, origName.trim(), visited);
            if (found) {
              return found;
            }
          }
        }
      }
    }

    // Check wildcard re-exports: export * from '...'
    for (const match of content.matchAll(/export\s+\*\s+from\s+['"]([^'"]+)['"]/g)) {
      const targetFile = this.#resolveModuleFile(match[1], file);
      if (targetFile) {
        const found = this.#findExportedSymbol(targetFile, symbolName, visited);
        if (found) {
          return found;
        }
      }
    }

    return undefined;
  }

  /**
   * Resolve the source file defining a symbol imported by a documentation file
   */
  static resolveSymbolFile(entryFile: string, symbolName: string, visited = new Set<string>()): string | undefined {
    const cacheKey = `${entryFile}#${symbolName}`;
    if (this.#symbolCache.has(cacheKey)) {
      return this.#symbolCache.get(cacheKey);
    }
    if (visited.has(entryFile) || !existsSync(entryFile)) {
      return undefined;
    }
    visited.add(entryFile);

    const content = readFileSync(entryFile, 'utf8');
    const supportFiles: string[] = [];

    for (const match of content.matchAll(/import\s+(?:type\s+)?(?:\{([^}]+)\}|([A-Za-z_$][\w$]*))\s+from\s+['"]([^'"]+)['"]/g)) {
      const [, named, defaultImport, source] = match;
      const targetFile = this.#resolveModuleFile(source, entryFile);
      if (!targetFile) {
        continue;
      }
      if (source.includes('doc.support')) {
        supportFiles.push(targetFile);
      }
      if (defaultImport === symbolName) {
        this.#symbolCache.set(cacheKey, targetFile);
        return targetFile;
      }
      if (named) {
        for (const part of named.split(',')) {
          const trimmed = part.trim().replace(/^type\s+/, '');
          const [origName, alias] = trimmed.split(/\s+as\s+/);
          if (origName?.trim() === symbolName || alias?.trim() === symbolName) {
            const found = this.#findExportedSymbol(targetFile, origName.trim(), new Set());
            if (found) {
              this.#symbolCache.set(cacheKey, found);
              return found;
            }
          }
        }
      }
    }

    for (const supportFile of supportFiles) {
      const found = this.resolveSymbolFile(supportFile, symbolName, visited);
      if (found) {
        this.#symbolCache.set(cacheKey, found);
        return found;
      }
    }

    this.#symbolCache.set(cacheKey, undefined);
    return undefined;
  }

  /**
   * Resolve the source file defining a symbol by walking the call stack for the closest caller outside @travetto/doc
   */
  static resolveSymbolFromStack(symbolName: string): string | undefined {
    const docRoot = path.dirname(fileURLToPath(new URL('../..', import.meta.url)));
    const stack = new Error().stack ?? '';
    const seen = new Set<string>();

    for (const line of stack.split('\n')) {
      const match = /\(([^():]+):\d+:\d+\)|^\s*at\s+([^():]+):\d+:\d+/.exec(line);
      const raw = match?.[1] ?? match?.[2];
      if (!raw || raw.startsWith('node:')) {
        continue;
      }
      const filePath = raw.startsWith('file://') ? fileURLToPath(raw) : raw;
      if (filePath.startsWith(docRoot) || seen.has(filePath)) {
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

  static readSource(input: Exclude<CodeSourceInput, Promise<string>>): SourceOutput {
    let file: string | undefined;
    let content: string | undefined;

    if (typeof input === 'string') {
      if (input.includes('\n') || input.includes(' ')) {
        content = input;
      } else {
        const resolved = path.resolve(input);
        if (existsSync(resolved)) {
          file = resolved;
        } else {
          file = RuntimeIndex.getSourceFile(input);
          if (!existsSync(file)) {
            file = PackageUtil.resolveImport(input, Runtime.mainSourcePath);
          }
        }
        content = readFileSync(file, 'utf8');
      }
    } else {
      const normalized = input.name.replace(/^[$]/, '');
      const docEntry = path.join(Runtime.mainSourcePath, 'DOC.tsx');
      file = SchemaRegistryIndex.has(input)
        ? RuntimeIndex.getSourceFile(SchemaRegistryIndex.resolveImport(input))
        : (this.resolveSymbolFromStack(input.name) ??
          this.resolveSymbolFile(docEntry, input.name) ??
          (normalized !== input.name
            ? (this.resolveSymbolFromStack(normalized) ?? this.resolveSymbolFile(docEntry, normalized))
            : undefined));
      if (!file || !existsSync(file)) {
        throw new RuntimeError(`Unknown file: ${input.name} => ${file}`);
      }
      content = readFileSync(file, 'utf8');
    }

    if (content) {
      content = content
        .split(/\n/)
        .map(line => line.replace(ESLINT_PATTERN, '').replace(ENV_KEY, (_, key) => `'${key}'`))
        .join('\n')
        .replace(/^\/\/# sourceMap.*$/gms, '')
        .replace(/[ ]*[/][/][ ]*@ts-expect-error[^\n]*\n/gms, '') // Excluding errors
        .replace(/^[ ]*[/][/][ ]*[{][{][^\n]*\n/gms, '') // Excluding conditional comments, full-line
        .replace(/[ ]*[/][/][ ]*[{][{][^\n]*/gms, ''); // Excluding conditional comments
    }

    if (file !== undefined) {
      const ext = path.extname(file);
      const type = ManifestModuleUtil.getFileType(file);
      const language = MOD_FILE_TO_LANG[type] ?? EXT_TO_LANG[ext] ?? ext.replace('.', '');
      return { content, file, language };
    } else {
      return { content, file: '', language: '' };
    }
  }

  static async readCodeSnippet(input: CodeSourceInput, startPattern: RegExp): Promise<SnippetOutput> {
    const result = this.readSource(await input);
    const lines = result.content.split(/\n/);
    const startIdx = lines.findIndex(line => startPattern.test(line));
    if (startIdx < 0) {
      throw new Error(`Pattern ${startPattern.source} not found in ${input}`);
    }
    return { file: result.file, startIdx, lines, language: result.language };
  }

  /**
   * Determine if a file is a decorator
   */
  static isDecorator(name: string, file: string): boolean {
    const key = `${name}:${file}`;
    if (key in this.#decCache) {
      return this.#decCache[key];
    }

    const text = this.readSource(file);
    const lines = text.content.split(/\n/g);

    const start = lines.findIndex(line => new RegExp(`function ${name}\\b`).test(line));
    let found = false;
    if (start > 0) {
      for (let i = start - 1; i > start - 3; i--) {
        if (lines[i].includes('@kind decorator')) {
          found = true;
          break;
        }
      }
    }
    this.#decCache[key] = found;
    return found;
  }

  /**
   * Clean code snippet
   * @returns
   */
  static buildOutline(code: string): string {
    let methodPrefix = '';
    code = code
      .split(/\n/)
      .map(line => {
        if (!methodPrefix) {
          const info = line.match(
            /^(\s{0,50})(?:(private|public)\s{1,10})?(?:static\s{1,10})?(?:async\s{1,10})?(?:[*]\s{0,10})?(?:(?:get|set)\s{1,10})?(\S{1,200})[<(](.{0,500})/
          );
          if (info) {
            const [, space, __name, rest] = info;
            if (!rest.endsWith(';')) {
              if (/\s{0,50}[{]\s{0,50}return.{0,200}$/.test(line)) {
                return line.replace(/\s{0,50}[{]\s{0,50}return.{0,200}$/, ';');
              } else {
                methodPrefix = space;
                return line.replace(/\s{0,50}[{]\s{0,50}$/, ';');
              }
            }
          }
          return line;
        } else {
          if (line.startsWith(`${methodPrefix}}`)) {
            methodPrefix = '';
          }
          return '';
        }
      })
      .filter(line => !/#|(\b(private|protected)\b)/.test(line))
      .filter(line => !!line)
      .join('\n');

    return code;
  }
}
