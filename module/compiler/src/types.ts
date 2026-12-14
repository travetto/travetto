import type { ChangeEventType, ManifestModule } from '@travetto/manifest';
import type { UnknownRecord } from '@travetto/transformer';

export type CompilerStateType =
  | 'startup'
  | 'init'
  | 'compile-start'
  | 'compile-end'
  | 'compile-failed'
  | 'watch-start'
  | 'watch-end'
  | 'reset'
  | 'closed';

export const READY_STATES: CompilerStateType[] = ['watch-start', 'compile-failed'];

export type CompilerLogPhase = 'failure' | 'error' | 'reset';
export type CompilerLogLevel = 'info' | 'debug' | 'warn' | 'error';

export type CompilerDiagnosticItem = {
  line: number;
  column: number;
  message: string;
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
export type CompilerWatchRawEvent = { action: ChangeEventType; file: string };
export type CompilerWatchEvent = { action: ChangeEventType; file: string; entry: CompileStateEntry; moduleFile: string };
export type CompilerWatcherOptions = {
  root: string;
  outputFolder: string;
  typesFolder: string;
  isCompilerFile?: (file: string) => boolean;
  getBySource?: (file: string) => CompileStateEntry | undefined;
  registerArbitraryFile?: (file: string) => CompileStateEntry | undefined;
  checkIfSourceChanged?: (file: string) => boolean;
};

type Scoped<T extends {}> = T & { workspace?: string };
export type CompilerChangeEvent = Scoped<{
  file: string;
  relativeFile: string;
  action: ChangeEventType;
  output: string;
  module: string;
  import: string;
  time: number;
}>;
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
export type CompilerStateEvent = Scoped<{ state: CompilerStateType; soft?: boolean; extra?: UnknownRecord }>;
export type FileChangeEvent = Scoped<{ files: { file: string; action: ChangeEventType }[]; time: number }>;
export type CompilerAllEvent = Scoped<{}>;

export type CompilerEvent =
  | { type: 'change'; payload: CompilerChangeEvent }
  | { type: 'log'; payload: CompilerLogEvent }
  | { type: 'progress'; payload: CompilerProgressEvent }
  | { type: 'state'; payload: CompilerStateEvent }
  | { type: 'all'; payload: CompilerAllEvent };

export type CompilerEventType = CompilerEvent['type'];
export type CompilerEventPayload<V> = (CompilerEvent & { type: V })['payload'];

export type CompilerServerInfo = {
  path: string;
  serverProcessId: number;
  compilerProcessId: number;
  state: CompilerStateType;
  watching: boolean;
  iteration: number;
  url: string;
  env?: Record<string, string>;
  messages?: Partial<Record<CompilerLogPhase, CompilerLogEvent[]>>;
};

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
