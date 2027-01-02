import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs as parseNodeArgs } from 'node:util';

import typescriptPackage from 'typescript/package.json' with { type: 'json' };

export type CompilerCliMode = 'build' | 'watch' | 'clean';

export type CompilerCliOptions = {
  mode: CompilerCliMode;
  noEmit: boolean;
  warnings: string[];
  force?: boolean;
  help?: boolean;
  version?: boolean;
};

const CLI_OPTIONS = {
  build: { type: 'boolean', short: 'b' },
  watch: { type: 'boolean', short: 'w' },
  clean: { type: 'boolean' },
  force: { type: 'boolean', short: 'f' },
  noEmit: { type: 'boolean' },
  project: { type: 'string', short: 'p' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' }
} as const;

const KNOWN_OPTION_NAMES = new Set(Object.keys(CLI_OPTIONS));

/**
 * Parse tsc-style command-line flags for trvc
 */
export function parseArgs(argv: string[]): CompilerCliOptions {
  const { values, tokens } = parseNodeArgs({
    args: argv,
    options: CLI_OPTIONS,
    strict: false,
    allowPositionals: true,
    tokens: true
  });

  const warnings: string[] = [];
  for (const token of tokens) {
    if (token.kind === 'option') {
      if (token.name === 'project') {
        warnings.push('-p is ignored, the compiler always targets the workspace');
      } else if (!KNOWN_OPTION_NAMES.has(token.name)) {
        warnings.push(`Unknown option '${token.rawName}' ignored`);
      }
    } else if (token.kind === 'positional') {
      warnings.push(`Unknown option '${token.value}' ignored`);
    }
  }

  const mode: CompilerCliMode = values.clean ? 'clean' : values.watch ? 'watch' : 'build';
  return {
    mode,
    noEmit: !!values.noEmit,
    warnings,
    ...(values.force ? { force: true } : {}),
    ...(values.help ? { help: true } : {}),
    ...(values.version ? { version: true } : {})
  };
}

/**
 * Format tsc-style usage text for trvc
 */
export function formatHelp(): string {
  return [
    'trvc [options]',
    '',
    'Options:',
    '  -b, --build     Build the workspace project (default)',
    '  -w, --watch     Watch input files and recompile on changes',
    '  -f, --force     Force rebuild of all workspace files',
    '  --clean         Remove compiled outputs and compiler caches',
    '  --noEmit        Type-check all files without writing outputs or updating manifests',
    '  -h, --help      Print this message',
    '  -v, --version   Print compiler and TypeScript versions'
  ].join('\n');
}

/**
 * Format compiler and TypeScript versions for --version output
 */
export function formatVersion(): string {
  const supportDirectory = path.dirname(fileURLToPath(import.meta.url));
  const sourcePackagePath = path.resolve(supportDirectory, '../package.json');
  const distPackagePath = path.resolve(supportDirectory, '../../package.json');
  const packagePath = existsSync(sourcePackagePath) ? sourcePackagePath : distPackagePath;
  const compilerVersion: string = JSON.parse(readFileSync(packagePath, 'utf8')).version;
  return `trvc ${compilerVersion} (TypeScript ${typescriptPackage.version})`;
}
