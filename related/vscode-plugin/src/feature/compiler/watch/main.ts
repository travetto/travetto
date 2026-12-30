import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import timers from 'node:timers/promises';

import * as vscode from 'vscode';

import { ExecUtil } from '@travetto/runtime';

import { ActivateOn } from '../../../core/activation.ts';
import { Workspace } from '../../../core/workspace.ts';
import { BaseFeature } from '../../base.ts';

const WATCH_BUILDING_PATTERN = /Starting compilation|File change detected/;
const WATCH_READY_PATTERN = /Found 0 errors\./;
const WATCH_ERROR_PATTERN = /Found (\d+) errors?\./;
const WATCH_FLAG_PATTERN = /(?:^|\s)(?:-w|--watch)(?:\s|$)/;
const COMPILER_ENTRY_PATTERN = /\/trvc\.(?:js|ts)(?:\s|$)/;
const STOP_TIMEOUT_MILLISECONDS = 2000;
const FORCE_KILL_TIMEOUT_MILLISECONDS = 1000;
const EXIT_POLL_INTERVAL_MILLISECONDS = 50;

function matchesWorkspaceCompilerWatch(commandLine: string, workspacePath: string, caseInsensitive: boolean): boolean {
  const normalizedCommand = caseInsensitive ? commandLine.replaceAll('\\', '/').toLowerCase() : commandLine.replaceAll('\\', '/');
  const rawWorkspace = workspacePath.replaceAll('\\', '/').replace(/\/+$/, '');
  const normalizedWorkspace = caseInsensitive ? rawWorkspace.toLowerCase() : rawWorkspace;
  return (
    COMPILER_ENTRY_PATTERN.test(normalizedCommand) &&
    WATCH_FLAG_PATTERN.test(normalizedCommand) &&
    normalizedCommand.includes(`${normalizedWorkspace}/`)
  );
}

/**
 * Keeps `trvc -w` running automatically in VS Code with a lightweight status bar and output channel
 */
@ActivateOn({ module: '@travetto/compiler', command: 'watch', alwaysActivate: true, priority: 1 })
export class CompilerWatchFeature extends BaseFeature {
  #process?: ChildProcess;
  #output?: vscode.OutputChannel;
  #statusBar?: vscode.StatusBarItem;
  #stopping = false;
  #generation = 0;
  #stopPromise?: Promise<unknown>;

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

  #attachStream(stream: NodeJS.ReadableStream | null, child: ChildProcess): void {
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
        if (this.#process === child) {
          this.#handleOutputLine(line);
        }
      }
    });
    stream.on('end', () => {
      if (buffer && this.#process === child) {
        this.#handleOutputLine(buffer);
      }
      buffer = '';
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
    this.#attachStream(child.stdout, child);
    this.#attachStream(child.stderr, child);
    child.on('exit', () => {
      if (this.#process === child) {
        this.#process = undefined;
        if (this.#statusBar) {
          this.#statusBar.text = this.#stopping ? '$(circle-slash) stopped' : '$(warning) stopped';
        }
      }
    });
  }

  #isProcessAlive(processId: number): boolean {
    try {
      process.kill(processId, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException)?.code === 'EPERM';
    }
  }

  async #waitForProcessExit(processId: number, timeoutMilliseconds: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMilliseconds;
    while (Date.now() < deadline) {
      if (!this.#isProcessAlive(processId)) {
        return true;
      }
      await timers.setTimeout(EXIT_POLL_INTERVAL_MILLISECONDS);
    }
    return !this.#isProcessAlive(processId);
  }

  async #terminateProcessId(processId: number): Promise<void> {
    if (!this.#isProcessAlive(processId)) {
      return;
    }
    try {
      process.kill(processId, 'SIGTERM');
    } catch {
      return;
    }
    if (await this.#waitForProcessExit(processId, STOP_TIMEOUT_MILLISECONDS)) {
      return;
    }
    try {
      process.kill(processId, 'SIGKILL');
    } catch {
      return;
    }
    await this.#waitForProcessExit(processId, FORCE_KILL_TIMEOUT_MILLISECONDS);
  }

  async #findWorkspaceWatchProcessIds(): Promise<number[]> {
    try {
      const workspacePath = Workspace.path;
      const isWindows = process.platform === 'win32';
      const command = isWindows ? 'powershell' : 'ps';
      const args = isWindows
        ? [
            '-NoProfile',
            '-Command',
            "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"
          ]
        : ['-ax', '-o', 'pid=,command='];

      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'] });
      const result = await ExecUtil.getResult(child, { catch: true });
      if (!result.valid || !result.stdout.trim()) {
        return [];
      }

      const entries: { processId: number; commandLine: string }[] = [];
      if (isWindows) {
        const parsed = JSON.parse(result.stdout.trim()) as
          | { ProcessId?: number; CommandLine?: string }
          | { ProcessId?: number; CommandLine?: string }[];
        for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
          if (typeof item.ProcessId === 'number' && typeof item.CommandLine === 'string') {
            entries.push({ processId: item.ProcessId, commandLine: item.CommandLine });
          }
        }
      } else {
        for (const line of result.stdout.split(/\r?\n/)) {
          const match = line.trim().match(/^(\d+)\s+(.*)$/);
          if (match) {
            entries.push({ processId: +match[1], commandLine: match[2] });
          }
        }
      }

      return entries
        .filter(
          entry => entry.processId !== process.pid && matchesWorkspaceCompilerWatch(entry.commandLine, workspacePath, isWindows)
        )
        .map(entry => entry.processId);
    } catch {
      return [];
    }
  }

  async #stop(): Promise<void> {
    this.#generation += 1;
    const child = this.#process;
    const previousStop = this.#stopPromise;
    this.#stopping = true;
    this.#process = undefined;
    if (this.#statusBar) {
      this.#statusBar.text = '$(circle-slash) stopped';
    }

    const stopOperation = (async () => {
      await previousStop;
      const processIds = new Set<number>();
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        processIds.add(child.pid);
      }
      for (const processId of await this.#findWorkspaceWatchProcessIds()) {
        processIds.add(processId);
      }
      await Promise.all([...processIds].map(processId => this.#terminateProcessId(processId)));
    })();

    this.#stopPromise = stopOperation;
    try {
      await stopOperation;
    } finally {
      if (this.#stopPromise === stopOperation) {
        this.#stopPromise = undefined;
      }
    }
  }

  async #restart(): Promise<void> {
    const generation = this.#generation + 1;
    await this.#stop();
    if (this.#generation !== generation) {
      return;
    }
    this.#start();
  }

  #clean(): void {
    const child = Workspace.spawnPackageCommand('trvc', ['--clean'], {
      cwd: Workspace.path,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout?.on('data', chunk => this.#output?.append(chunk.toString()));
    child.stderr?.on('data', chunk => this.#output?.append(chunk.toString()));
  }

  async #viewOutput(): Promise<void> {
    const currentDocument = vscode.window.activeTextEditor?.document;
    if (!currentDocument) {
      return;
    }

    const file = currentDocument.uri.fsPath;
    const resolved = Workspace.resolveManifestIndexFileFromFile(file);
    const outputFile = resolved?.[1].outputFilePath;
    if (outputFile && existsSync(outputFile)) {
      const document = await vscode.workspace.openTextDocument(outputFile);
      await vscode.window.showTextDocument(document);
      return;
    }

    const message = `Compiled output does not exist for ${outputFile ?? file}`;
    this.#output?.appendLine(message);
    void vscode.window.showWarningMessage(message);
  }

  activate(context: vscode.ExtensionContext): void {
    this.#output = vscode.window.createOutputChannel('Travetto Compiler');
    this.#statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.#statusBar.tooltip = 'Travetto Compiler (click to show output)';
    this.#statusBar.command = `${this.moduleCommand}:showOutput`;
    context.subscriptions.push(this.#output, this.#statusBar);

    this.register('restart', () => this.#restart());
    this.register('stop', () => this.#stop());
    this.register('clean', () => this.#clean());
    this.register('showOutput', () => this.#output?.show(true));
    this.register('viewOutput', () => this.#viewOutput());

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

  deactivate(): Promise<void> {
    return this.#stop();
  }
}
