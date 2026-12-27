import type * as tss from 'typescript/sync';

import type { ChangeEventType, ManifestModule } from '@travetto/manifest';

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
export type CompileStateEntry = {
  sourceFilePath: string;
  outputFilePath: string;
  module: ManifestModule;
  import: string;
  moduleFile: string;
};
export type StartupDeltaEvent = {
  type: ChangeEventType;
  sourceFilePath: string;
  outputFilePath: string;
};
export type CompilerWatchEvent = { action: ChangeEventType; file: string; entry: CompileStateEntry; moduleFile: string };

export class CompilerReset extends Error {}
