import type * as tss from 'typescript/sync';

import type { ChangeEventType, ManifestModule } from '@travetto/manifest';

export type CompilerLogPhase = 'failure' | 'error' | 'reset';
export type CompilerLogLevel = 'info' | 'debug' | 'warn' | 'error';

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

type Scoped<T extends {}> = T & { workspace?: string };
export type CompilerLogEvent = Scoped<{
  level: CompilerLogLevel;
  message: string;
  time?: number;
  args?: unknown[];
  scope?: string;
  phase?: CompilerLogPhase;
  file?: string;
}>;
export type CompilerProgressEvent = Scoped<{
  idx: number;
  total: number;
  message: string;
  operation: 'compile';
  failures: number;
  complete?: boolean;
}>;

export class CompilerReset extends Error {
  files?: string[];
  soft?: boolean;
  constructor(message: string, extra?: ErrorOptions & { files?: string[]; soft?: boolean }) {
    super(message, extra);
    this.files = extra?.files;
    this.soft = extra?.soft;
  }
}

const toInput = (config?: unknown) => (!config ? {} : Array.isArray(config) ? { args: config } : { args: [config] });

export abstract class CompilerLogger {
  /** Log event with filtering by level */
  abstract render(event: CompilerLogEvent): void;

  info(message: string, params?: unknown, override?: Partial<CompilerLogEvent>): void {
    this.render({ ...toInput(params), ...override, level: 'info', message });
  }
  debug(message: string, params?: unknown, override?: Partial<CompilerLogEvent>): void {
    this.render({ ...toInput(params), ...override, level: 'debug', message });
  }
  warn(message: string, params?: unknown, override?: Partial<CompilerLogEvent>): void {
    this.render({ ...toInput(params), ...override, level: 'warn', message });
  }
  error(message: string, params?: unknown, override?: Partial<CompilerLogEvent>): void {
    this.render({ ...toInput(params), ...override, level: 'error', message });
  }
}

export type CompilerLoggerShape = Omit<CompilerLogger, 'render'>;
