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
  sourceFile: string;
  i: number;
  total: number;
  duration: number;
};
export type CompileStateEntry = {
  sourceFile: string;
  outputFile: string;
  module: ManifestModule;
  import: string;
  moduleFile: string;
};
export type StartupDeltaEvent = {
  type: ChangeEventType;
  sourceFile: string;
  outputFile: string;
};
export type CompilerWatchEvent = { action: ChangeEventType; file: string; entry: CompileStateEntry; moduleFile: string };

export class CompilerReset extends Error {
  files?: string[];
  soft?: boolean;
  constructor(message: string, extra?: ErrorOptions & { files?: string[]; soft?: boolean }) {
    super(message, extra);
    this.files = extra?.files;
    this.soft = extra?.soft;
  }
}
