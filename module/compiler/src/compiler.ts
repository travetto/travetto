import { setMaxListeners } from 'node:events';

import { getManifestContext, type ManifestContext, ManifestIndex, ManifestModuleUtil, ManifestUtil } from '@travetto/manifest';
import { type WorkspaceChangeEvent, WorkspaceWatcher } from '@travetto/watch';

import { CommonUtil } from './common.ts';
import { CompilerEmitUtil } from './emit.ts';
import { Log as log } from './log.ts';
import { CompilerProgram } from './program.ts';
import { CompilerState } from './state.ts';
import {
  type CompileEmitEvent,
  type CompilerDiagnosticItem,
  CompilerReset,
  type CompilerWatchEvent,
  type CompilerWatchOptions,
  type StartupDeltaEvent
} from './types.ts';
import { CompilerUtil } from './util.ts';

const formatWatchTime = (): string => new Date().toLocaleTimeString();
const formatErrorSummary = (count: number): string => (count === 1 ? 'Found 1 error.' : `Found ${count} errors.`);
const FSEVENTS_DROPPED_PATTERN = /Events were dropped by the FSEvents client/i;
const MAX_WATCHER_RESETS = 3;
const WATCHER_RESET_WINDOW_MS = 60_000;

export interface CompilerRunOptions {
  watch?: boolean;
  noEmit?: boolean;
  watchOptions?: CompilerWatchOptions;
}

/**
 * Compilation support
 */
export class Compiler {
  /**
   * Determine if a watcher error indicates macOS FSEvents dropped events and requires a rescan
   */
  static isDroppedEventsError(error: unknown): boolean {
    return error instanceof Error && FSEVENTS_DROPPED_PATTERN.test(error.message);
  }

  /**
   * Record a watcher reset timestamp and return whether another restart is allowed within the rolling window
   */
  static recordWatcherReset(
    timestamps: number[],
    now = Date.now(),
    maxResets = MAX_WATCHER_RESETS,
    windowMs = WATCHER_RESET_WINDOW_MS
  ): boolean {
    const recent = timestamps.filter(timestamp => now - timestamp < windowMs);
    recent.push(now);
    timestamps.length = 0;
    timestamps.push(...recent);
    return timestamps.length <= maxResets;
  }

  /**
   * Run compiler as a main entry point
   */
  static async main(options: { watch?: boolean; clean?: boolean; noEmit?: boolean } = {}): Promise<boolean> {
    CommonUtil.enableSourceMaps();
    const watch = !!options.watch;
    const noEmit = !!options.noEmit;
    const baseContext = ManifestUtil.getWorkspaceContext(getManifestContext());
    log.workspace = baseContext.workspace.path;

    let cachedConfig: ReturnType<typeof CompilerProgram.readWorkspaceConfig> | undefined;
    const loadWorkspaceConfig = (): { context: ManifestContext; watchOptions: CompilerWatchOptions } => {
      const parsedConfig = cachedConfig ?? CompilerProgram.readWorkspaceConfig(baseContext.workspace.path, baseContext.build.outputFolder);
      cachedConfig = undefined;
      return {
        context: {
          ...baseContext,
          build: {
            ...baseContext.build,
            outputFolder: parsedConfig.outputFolder
          }
        },
        watchOptions: parsedConfig.watchOptions
      };
    };

    try {
      cachedConfig = CompilerProgram.readWorkspaceConfig(baseContext.workspace.path, baseContext.build.outputFolder);
    } catch (error) {
      const message = error instanceof Error ? error.message : `${error}`;
      console.error(message);
      process.exitCode = 1;
      return false;
    }

    if (options.clean) {
      const cleanContext: ManifestContext = {
        ...baseContext,
        build: {
          ...baseContext.build,
          outputFolder: cachedConfig.outputFolder
        }
      };
      await CompilerUtil.clearCaches(cleanContext, true);
    }

    const watcherResetTimestamps: number[] = [];

    while (true) {
      try {
        const { context, watchOptions } = loadWorkspaceConfig();
        const manifest = await ManifestUtil.buildManifest(context);
        const manifestIndex = new ManifestIndex(manifest);
        const delta = noEmit ? [] : await CompilerUtil.computeStartupDelta(manifestIndex);
        const state = await CompilerState.get(manifestIndex, watch, noEmit);
        return await new Compiler(context, state, delta, { watch, noEmit, watchOptions }).run();
      } catch (error) {
        if (error instanceof CompilerReset && watch) {
          if (Compiler.isDroppedEventsError(error.cause) && !Compiler.recordWatcherReset(watcherResetTimestamps)) {
            log.error('Too many file watcher resets in a short window; shutting down', error.message, { phase: 'error' });
            process.exitCode = 1;
            return false;
          }
          log.warn(`Restarting compiler: ${error.message}`);
          continue;
        }
        const message = error instanceof Error ? error.message : `${error}`;
        if (message.startsWith('error TS5057:')) {
          console.error(message);
        } else {
          log.error('Fatal initialization error in compiler', error, { phase: 'error' });
        }
        process.exitCode = 1;
        return false;
      }
    }
  }

  #context: ManifestContext;
  #state: CompilerState;
  #watch: boolean;
  #noEmit: boolean;
  #shutdownController: AbortController;
  #shutdownSignal: AbortSignal;
  #shuttingDown = false;
  #deltaEvents: StartupDeltaEvent[];
  #watcher?: WorkspaceWatcher;
  #sigintHandler = (): void => {
    this.#shutdown('manual', undefined, 130);
  };
  #sigtermHandler = (): void => {
    this.#shutdown('manual', undefined, 143);
  };

  constructor(
    context: ManifestContext,
    state: CompilerState,
    deltaEvents: StartupDeltaEvent[],
    options: boolean | CompilerRunOptions = false
  ) {
    const resolvedOptions: CompilerRunOptions = typeof options === 'boolean' ? { watch: options } : options;
    this.#context = context;
    this.#state = state;
    this.#watch = !!resolvedOptions.watch;
    this.#noEmit = !!resolvedOptions.noEmit;
    this.#deltaEvents = deltaEvents;

    this.#shutdownController = new AbortController();
    this.#shutdownSignal = this.#shutdownController.signal;
    setMaxListeners(1000, this.#shutdownSignal);

    if (this.#watch) {
      const ignores = CompilerEmitUtil.normalizeWatchIgnores(resolvedOptions.watchOptions);
      this.#watcher = new WorkspaceWatcher({
        context: this.#context,
        signal: this.#shutdownSignal,
        ...(ignores.length ? { ignores } : {})
      });
      process.once('SIGINT', this.#sigintHandler).once('SIGTERM', this.#sigtermHandler);
    }
  }

  #writeDiagnostics(diagnostics: readonly CompilerDiagnosticItem[]): void {
    if (!diagnostics.length) {
      return;
    }
    const formatted = CompilerEmitUtil.formatDiagnosticsForDisplay(diagnostics, this.#state.getFormatDiagnosticsHost());
    if (formatted) {
      process.stdout.write(formatted.endsWith('\n') ? formatted : `${formatted}\n`);
    }
  }

  #logWatchSummary(): void {
    console.log(`[${formatWatchTime()}] ${formatErrorSummary(this.#state.getTotalErrorCount())} Watching for file changes.`);
  }

  #shutdown(mode: 'error' | 'manual' | 'complete', errorMessage?: string, exitCode?: number): void {
    if (this.#shuttingDown) {
      return;
    }

    this.#shuttingDown = true;
    switch (mode) {
      case 'manual': {
        process.exitCode = exitCode ?? 130;
        break;
      }
      case 'error': {
        process.exitCode = exitCode ?? 1;
        if (errorMessage) {
          log.error('Shutting down due to failure', errorMessage, { phase: 'error' });
        }
        break;
      }
    }

    process.removeListener('SIGINT', this.#sigintHandler);
    process.removeListener('SIGTERM', this.#sigtermHandler);
    this.#state.dispose();
    this.#shutdownController.abort();
  }

  /**
   * Log compilation statistics
   */
  logStatistics(metrics: CompileEmitEvent[]): void {
    const durations = metrics.map(event => event.duration);
    const total = durations.reduce((a, b) => a + b, 0);
    const average = total / durations.length;
    const sorted = [...durations].sort((a, b) => a - b);
    const median = sorted[Math.trunc(sorted.length / 2)];

    const slowest = [...metrics]
      .sort((a, b) => b.duration - a.duration)
      .slice(0, 5)
      .map(event => ({ file: event.file, duration: event.duration }));

    log.debug('Compilation Statistics', {
      files: metrics.length,
      totalTime: total,
      averageTime: Math.round(average),
      medianTime: median,
      slowest
    });
  }

  /**
   * Emit all files as a stream
   */
  async *emit(files: string[]): AsyncIterable<CompileEmitEvent> {
    let index = 0;
    let lastSent = Date.now();
    let failures = 0;

    for await (const result of this.#state.compileAffectedFiles(files)) {
      const nodeModuleSeparator = 'node_modules/';
      const nodeModuleIndex = result.sourceFile.lastIndexOf(nodeModuleSeparator);
      const importName =
        nodeModuleIndex >= 0 ? result.sourceFile.substring(nodeModuleIndex + nodeModuleSeparator.length) : result.sourceFile;

      if (result.diagnostics.length) {
        failures += result.diagnostics.length;
        this.#writeDiagnostics(result.diagnostics);
      }

      yield { file: importName, sourceFile: result.sourceFile, i: (index += 1), total: files.length, duration: result.duration };
      if (Date.now() - lastSent > 50) {
        lastSent = Date.now();
        await log.onProgressEvent({ total: files.length, idx: index, failures, message: importName, operation: 'compile' });
      }
      if (this.#shutdownSignal.aborted) {
        break;
      }
    }

    await log.onProgressEvent({
      total: files.length,
      idx: files.length,
      failures,
      message: 'Complete',
      operation: 'compile',
      complete: true
    });

    await CommonUtil.queueMacroTask();
    log.debug(`Compiled ${index} files`);
  }

  #resolveWatchEvents(events: WorkspaceChangeEvent[]): CompilerWatchEvent[] {
    const resolved: CompilerWatchEvent[] = [];
    for (const event of events) {
      if (this.#state.isCompilerFile(event.sourceFile)) {
        throw new CompilerReset('Compiler files changed', { files: [event.sourceFile], soft: true });
      }
      if (!ManifestModuleUtil.isSourceType(event.sourceFile)) {
        continue;
      }
      let action = event.action;
      let entry = this.#state.getBySource(event.sourceFile);
      if (!entry && action !== 'delete') {
        entry = this.#state.registerArbitraryFile(event.sourceFile);
        if (entry) {
          action = 'create';
        }
      }
      if (entry) {
        resolved.push({ action, file: entry.sourceFile, entry, moduleFile: entry.moduleFile });
      }
    }
    return resolved;
  }

  async #onWatchBatch(workspaceEvents: WorkspaceChangeEvent[]): Promise<void> {
    const events = this.#resolveWatchEvents(workspaceEvents);
    if (!events.length) {
      return;
    }

    console.log(`[${formatWatchTime()}] File change detected. Starting incremental compilation...`);

    if (this.#noEmit) {
      this.#state.updateManifestInMemory(events);
      for (const event of events) {
        if (event.action === 'delete') {
          this.#state.removeSource(event.entry.sourceFile);
        } else {
          this.#state.resetSource(event.entry.sourceFile);
        }
      }
      const diagnostics = await this.#state.checkAllFiles();
      this.#writeDiagnostics(diagnostics);
      this.#logWatchSummary();
      return;
    }

    this.#state.updateManifestInMemory(events);
    await this.#state.ensureDependencies();

    const deleteEvents = events.filter(event => event.action === 'delete');
    const createOrUpdateEvents = events.filter(event => event.action !== 'delete');
    for (const event of createOrUpdateEvents) {
      if (event.action === 'update') {
        this.#state.resetSource(event.entry.sourceFile);
      }
    }
    const affected = new Set(createOrUpdateEvents.map(event => event.entry.sourceFile));

    for (const deleteEvent of deleteEvents) {
      this.#state.getImporters(deleteEvent.entry.sourceFile).forEach(importer => affected.add(importer));
      if (this.#state.removeSource(deleteEvent.entry.sourceFile)) {
        log.debug(`Removed ${deleteEvent.entry.sourceFile}, ${deleteEvent.entry.outputFile}`);
      }
    }
    deleteEvents.forEach(deleteEvent => affected.delete(deleteEvent.entry.sourceFile));

    for await (const result of this.#state.compileAffectedFiles([...affected])) {
      if (result.diagnostics.length) {
        this.#writeDiagnostics(result.diagnostics);
      }
    }

    await this.#state.writeBatchManifests(events);
    this.#logWatchSummary();
  }

  /**
   * Run the compiler
   */
  async run(): Promise<boolean> {
    log.debug('Compilation started');
    log.debug(`Compiler loaded: ${this.#deltaEvents.length} files changed`);

    if (this.#watch) {
      console.log(`[${formatWatchTime()}] Starting compilation in watch mode...`);
    }

    if (this.#watcher && !this.#shutdownSignal.aborted) {
      await this.#watcher.start();
    }

    if (this.#noEmit) {
      const diagnostics = await this.#state.checkAllFiles();
      this.#writeDiagnostics(diagnostics);
    } else {
      const deleteEvents = this.#deltaEvents.filter(event => event.type === 'delete');
      const createOrUpdateEvents = this.#deltaEvents.filter(event => event.type !== 'delete');

      if (deleteEvents.length) {
        for (const deleteEvent of deleteEvents) {
          if (this.#state.removeSource(deleteEvent.sourceFile, deleteEvent.outputFile)) {
            log.debug(`Purging deleted output ${deleteEvent.sourceFile}`);
          }
        }
      }

      const metrics: CompileEmitEvent[] = [];
      const isCompilerChanged = createOrUpdateEvents.some(event => this.#state.isCompilerFile(event.sourceFile));
      const changedFiles = isCompilerChanged ? this.#state.getAllFiles() : createOrUpdateEvents.map(event => event.sourceFile);

      if (changedFiles.length) {
        for await (const event of this.emit(changedFiles)) {
          metrics.push(event);
        }
        if (this.#shutdownSignal.aborted) {
          log.debug('Compilation aborted');
        } else if (this.#state.hasErrors()) {
          log.debug('Compilation failed');
        } else {
          log.debug('Compilation succeeded');
        }
      }

      if (changedFiles.length || deleteEvents.length || !this.#state.hasManifestOnDisk()) {
        await this.#state.rebuildManifests(!!this.#watch && !this.#state.hasErrors());
      }

      if (process.env.TRV_BUILD === 'debug' && metrics.length) {
        this.logStatistics(metrics);
      }
    }

    if (this.#watcher && !this.#shutdownSignal.aborted) {
      await this.#state.getProgram();
      this.#logWatchSummary();
      if (!this.#noEmit) {
        void this.#state.ensureDependencies(this.#shutdownSignal, true);
      }

      try {
        await this.#watcher.watchBatch(batch => this.#onWatchBatch(batch));
      } catch (error) {
        if (error instanceof CompilerReset) {
          this.#shutdown('complete');
          throw error;
        }
        if (Compiler.isDroppedEventsError(error)) {
          this.#shutdown('complete');
          throw new CompilerReset('File system events dropped; rescanning', { cause: error, soft: true });
        }
        if (error instanceof Error) {
          this.#shutdown('error', error.message);
          return false;
        }
      }
    }

    const hasErrors = this.#state.hasErrors();
    const exitCode = CompilerEmitUtil.resolveExitCode({
      hasErrors,
      noEmit: this.#noEmit,
      noEmitOnError: this.#state.getNoEmitOnError()
    });
    if (hasErrors && !this.#watch) {
      this.#shutdown('error', undefined, exitCode);
      return false;
    }

    log.debug('Compiler process shutdown');
    this.#shutdown('complete');
    return !hasErrors;
  }
}
