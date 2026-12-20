import type { ChildProcess } from 'node:child_process';

import * as vscode from 'vscode';

import { ActivateOn } from '../../../core/activation.ts';
import { Workspace } from '../../../core/workspace.ts';
import { BaseFeature } from '../../base.ts';

const WATCH_BUILDING_PATTERN = /Starting compilation|File change detected/;
const WATCH_READY_PATTERN = /Found 0 errors\./;
const WATCH_ERROR_PATTERN = /Found (\d+) errors?\./;

/**
 * Keeps `trvc -w` running automatically in VS Code with a lightweight status bar and output channel
 */
@ActivateOn({ module: '@travetto/compiler', command: 'watch', alwaysActivate: true, priority: 1 })
export class CompilerWatchFeature extends BaseFeature {
  #process?: ChildProcess;
  #output?: vscode.OutputChannel;
  #statusBar?: vscode.StatusBarItem;
  #stopping = false;

  #handleOutputLine(line: string): void {
    if (!this.#statusBar) {
      return;
    }
    if (WATCH_BUILDING_PATTERN.test(line)) {
      this.#statusBar.text = '$(sync~spin) building';
    } else if (WATCH_READY_PATTERN.test(line)) {
      this.#statusBar.text = '$(check) ready';
    } else {
      const errorMatch = line.match(WATCH_ERROR_PATTERN);
      if (errorMatch) {
        this.#statusBar.text = `$(error) errors (${errorMatch[1]})`;
      }
    }
  }

  #attachStream(stream: NodeJS.ReadableStream | null): void {
    if (!stream) {
      return;
    }
    let buffer = '';
    stream.on('data', chunk => {
      const text = chunk.toString();
      this.#output?.append(text);
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        this.#handleOutputLine(line);
      }
    });
    stream.on('end', () => {
      if (buffer) {
        this.#handleOutputLine(buffer);
        buffer = '';
      }
    });
  }

  #start(): void {
    if (this.#process) {
      return;
    }
    this.#stopping = false;
    if (this.#statusBar) {
      this.#statusBar.text = '$(sync~spin) building';
      this.#statusBar.show();
    }
    const child = Workspace.spawnPackageCommand('trvc', ['-w'], {
      cwd: Workspace.path,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.#process = child;
    this.#attachStream(child.stdout);
    this.#attachStream(child.stderr);
    child.on('exit', () => {
      if (this.#process === child) {
        this.#process = undefined;
      }
      if (this.#statusBar) {
        this.#statusBar.text = this.#stopping ? '$(circle-slash) stopped' : '$(warning) stopped';
      }
    });
  }

  #stop(): void {
    if (!this.#process) {
      return;
    }
    this.#stopping = true;
    const child = this.#process;
    this.#process = undefined;
    child.kill('SIGTERM');
    if (this.#statusBar) {
      this.#statusBar.text = '$(circle-slash) stopped';
    }
  }

  #restart(): void {
    this.#stop();
    this.#start();
  }

  activate(context: vscode.ExtensionContext): void {
    this.#output = vscode.window.createOutputChannel('Travetto Compiler');
    this.#statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.#statusBar.tooltip = 'Travetto Compiler';
    context.subscriptions.push(this.#output, this.#statusBar);

    this.register('restart', () => this.#restart());
    this.register('stop', () => this.#stop());

    const autoWatch = vscode.workspace.getConfiguration('travetto.compiler').get<boolean>('autoWatch', true);
    const hasActiveWatchTask = vscode.tasks.taskExecutions.some(
      execution =>
        execution.task.definition.type === 'travetto' &&
        (execution.task.definition.command === '-w' || execution.task.definition.command === 'watch')
    );

    if (autoWatch && !hasActiveWatchTask) {
      this.#start();
    }
  }

  deactivate(): void {
    this.#stop();
  }
}
