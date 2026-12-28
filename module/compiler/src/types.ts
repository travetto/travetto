import type * as tss from 'typescript/sync';

import type { ChangeEventType } from '@travetto/manifest';

export type CompilerDiagnosticItem = {
  line: number;
  column: number;
  message: string;
  code?: number;
  raw?: tss.Diagnostic;
};

export type CompilerWatchOptions = {
  excludeDirectories?: string[];
  excludeFiles?: string[];
};

export type CompileEmitEvent = {
  file: string;
  sourceFilePath: string;
  i: number;
  total: number;
  duration: number;
};

export type CompilerSourceEntry = {
  sourceFilePath: string;
  outputFilePath: string;
  rootDir: string;
  outDir: string;
  order?: number;
};

export type CompileStateEntry = {
  sourceFilePath: string;
  outputFilePath: string;
  rootDir: string;
  outDir: string;
  moduleFile: string;
  order: number;
};

export type StartupDeltaEvent = {
  type: ChangeEventType;
  sourceFilePath: string;
  outputFilePath: string;
};

export type CompilerWatchEvent = { action: ChangeEventType; file: string; entry: CompileStateEntry; moduleFile: string };

export class CompilerReset extends Error {}
