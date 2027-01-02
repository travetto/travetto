import { appendFileSync, closeSync, createWriteStream, mkdirSync, openSync, type WriteStream } from 'node:fs';
import path from 'node:path';

import { Config, EnvVar } from '@travetto/config';
import { Injectable, PostConstruct } from '@travetto/di';
import { Env, Runtime, ShutdownManager } from '@travetto/runtime';

import type { LogAppender, LogEvent } from '../types.ts';

@Config('log')
export class FileLogAppenderConfig {
  @EnvVar(Env.TRV_LOG_OUTPUT.key)
  output?: 'file' | string;

  writeSync = false;

  @PostConstruct()
  finalizeConfig(): void {
    if (!this.output || this.output === 'file' || this.output === 'console') {
      this.output = Runtime.toolPath('@', 'output.log');
    }
  }
}

/**
 * File Logging Appender
 */
@Injectable()
export class FileLogAppender implements LogAppender {
  stream?: WriteStream;
  appendDescriptor?: number;

  constructor(config: FileLogAppenderConfig) {
    mkdirSync(path.dirname(config.output!), { recursive: true });
    if (config.writeSync) {
      this.appendDescriptor = openSync(config.output!, 'a');
      const descriptor = this.appendDescriptor;
      ShutdownManager.onShutdown(() => {
        try {
          closeSync(descriptor);
        } catch {}
      });
    } else {
      this.stream = createWriteStream(config.output!, { autoClose: true, flags: 'a' });
      const stream = this.stream;
      ShutdownManager.onShutdown(() => new Promise<void>(resolve => stream.end(() => resolve())));
    }
  }

  append(event: LogEvent, formatted: string): void {
    if (this.stream) {
      this.stream.write(`${formatted}\n`);
    } else {
      appendFileSync(this.appendDescriptor!, `${formatted}\n`);
    }
  }
}
