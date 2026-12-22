import type tty from 'node:tty';

import { AsyncIterableHelper, Env, Util } from '@travetto/runtime';

import { TerminalUtil } from './util.ts';
import { TerminalWriter } from './writer.ts';

type TerminalStreamingConfig = { minDelay?: number; outputStreamToMain?: boolean };
type Coord = { x: number; y: number };

export const WAIT_TOKEN = '%WAIT%';
const STD_WAIT_STATES = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'.split('');
const SPINNER_INTERVAL_MS = 80;
const DEFAULT_TERMINAL_SIZE = 120;

const lineStatus = (line: string): string => line.replace(WAIT_TOKEN, ' ');
const lineMain = (line: string): string => line.replace(WAIT_TOKEN, '').trim();

/** An basic tty wrapper */
export class Terminal {
  #interactive: boolean;
  #writer: TerminalWriter;
  #width: number;
  #height: number;
  #output: tty.WriteStream;
  #waitIndex = 0;

  async #showWaitingIndicator(position: Coord, signal: AbortSignal): Promise<void> {
    let done = false;
    signal.addEventListener('abort', () => (done = true));
    while (!done) {
      await this.#writer
        .setPosition(position)
        .write(STD_WAIT_STATES[(this.#waitIndex += 1) % STD_WAIT_STATES.length])
        .commit(true);
      await Util.blockingTimeout(SPINNER_INTERVAL_MS);
    }
  }

  constructor(output?: tty.WriteStream, config?: { width?: number; height?: number }) {
    this.#output = output ?? process.stdout;
    this.#interactive = TerminalUtil.isInteractive(this.#output);
    this.#width = config?.width ?? (this.#output.isTTY ? this.#output.columns : DEFAULT_TERMINAL_SIZE);
    this.#height = config?.height ?? (this.#output.isTTY ? this.#output.rows : DEFAULT_TERMINAL_SIZE);
    this.#writer = new TerminalWriter(this);
  }

  get output(): tty.WriteStream {
    return this.#output;
  }
  get width(): number {
    return this.#width;
  }
  get height(): number {
    return this.#height;
  }
  get writer(): TerminalWriter {
    return this.#writer;
  }
  get interactive(): boolean {
    return this.#interactive;
  }

  /**
   * Stream lines if interactive, with waiting indicator, otherwise print out
   */
  async streamLines(source: AsyncIterable<string | undefined>): Promise<void> {
    if (!this.#interactive) {
      await AsyncIterableHelper.from(source)
        .filter(Boolean)
        .forEach(line => this.#writer.writeLine(`> ${line}`).commit());
    } else {
      await this.streamToBottom(
        AsyncIterableHelper.from(source).map(line => `%WAIT% ${line}`),
        { outputStreamToMain: true }
      );
    }
  }

  /**
   * Allows for writing at bottom of screen with scrolling support for main content
   */
  async streamToBottom(source: AsyncIterable<string | undefined>, config: TerminalStreamingConfig = {}): Promise<void> {
    const writePosition = { x: 0, y: -1 };
    const minDelay = config.minDelay ?? 0;

    let previous: string | undefined;
    let stop: AbortController | undefined;
    let start = Date.now();

    try {
      await this.#writer
        .hideCursor()
        .storePosition()
        .scrollRange({ end: -2 })
        .restorePosition()
        .changePosition({ y: -1 })
        .write('\n')
        .commit();

      for await (const line of source) {
        // Previous line
        if (previous && config.outputStreamToMain) {
          await this.writer.writeLine(lineMain(previous)).commit();
        }

        if (line && Date.now() - start >= minDelay) {
          start = Date.now();
          stop?.abort();
          this.writer.setPosition(writePosition).write(lineStatus(line)).clearLine(1).commit(true);

          const idx = line.indexOf(WAIT_TOKEN);
          if (idx >= 0) {
            stop = new AbortController();
            this.#showWaitingIndicator({ y: writePosition.y, x: idx }, stop.signal);
          }
        }

        previous = line;
      }

      stop?.abort();
      if (previous !== undefined && config.outputStreamToMain) {
        await this.writer.writeLine(lineMain(previous)).commit();
      }

      await this.#writer.setPosition(writePosition).clearLine().commit(true);
    } finally {
      await this.#writer.reset().commit();
    }
  }

  /**
   * Consumes a stream, of events, tied to specific list indices, and updates in place
   */
  async streamList(source: AsyncIterable<{ idx: number; text: string; done?: boolean }>): Promise<void> {
    if (!this.#interactive) {
      const collected = [];
      for await (const event of source) {
        if (event.done) {
          collected[event.idx] = event.text;
        }
      }
      await this.#writer.writeLines(collected).commit();
      return;
    }

    let max = 0;
    try {
      await this.#writer.hideCursor().commit();
      for await (const { idx, text } of source) {
        if (idx > max) {
          await this.#writer.write('\n'.repeat(idx)).changePosition({ y: -idx }).commit();
          max = idx;
        }
        await this.#writer.changePosition({ y: idx }).writeFullWidth(text).changePosition({ y: -idx }).commit();
      }
    } finally {
      await this.#writer
        .changePosition({ y: max + 1 })
        .writeLine('\n')
        .reset()
        .commit();
    }
  }
}
