import { setMaxListeners } from 'node:events';

import { getManifestContext, type ManifestContext, ManifestIndex, ManifestModuleUtil, ManifestUtil, path } from '@travetto/manifest';
import { type WorkspaceChangeEvent, WorkspaceWatcher } from '@travetto/watch';

import { CommonUtil } from './common.ts';
import { Log as log } from './log.ts';
import { CompilerState } from './state.ts';
import { type CompileEmitEvent, CompilerReset, type CompilerWatchEvent, type StartupDeltaEvent } from './types.ts';
import { CompilerUtil } from './util.ts';

/**
 * Compilation support
 */
export class Compiler {
  /**
   * Run compiler as a main entry point
   */
  static async main(options: { watch?: boolean; clean?: boolean } = {}): Promise<boolean> {
    CommonUtil.enableSourceMaps();
    const watch = options.watch ?? process.env.TRV_COMPILER_WATCH === 'true';
    const context = ManifestUtil.getWorkspaceContext(getManifestContext());
    log.workspace = context.workspace.path;

    if (options.clean) {
      await CompilerUtil.clearCaches(context, true);
    }

    while (true) {
      try {
        const manifest = await ManifestUtil.buildManifest(context);
        const manifestIndex = new ManifestIndex(manifest);
        const delta = await CompilerUtil.computeStartupDelta(manifestIndex);
        const state = await CompilerState.get(manifestIndex, watch);
        return await new Compiler(context, state, delta, watch).run();
      } catch (error) {
        if (error instanceof CompilerReset && watch) {
          log.warn(`Restarting compiler: ${error.message}`);
          continue;
        }
        log.error('Fatal initialization error in compiler', error, { phase: 'error' });
        process.exitCode = 1;
        return false;
      }
    }
  }

  #context: ManifestContext;
  #state: CompilerState;
  #watch?: boolean;
  #shutdownController: AbortController;
  #shutdownSignal: AbortSignal;
  #shuttingDown = false;
  #deltaEvents: StartupDeltaEvent[];
  #watcher?: WorkspaceWatcher;
  #signalHandler = (): void => {
    this.#shutdown('manual');
  };

  constructor(context: ManifestContext, state: CompilerState, deltaEvents: StartupDeltaEvent[], watch?: boolean) {
    this.#context = context;
    this.#state = state;
    this.#watch = watch;
    this.#deltaEvents = deltaEvents;

    this.#shutdownController = new AbortController();
    this.#shutdownSignal = this.#shutdownController.signal;
    setMaxListeners(1000, this.#shutdownSignal);

    if (watch) {
      this.#watcher = new WorkspaceWatcher({ context: this.#context, signal: this.#shutdownSignal });
      process.once('SIGINT', this.#signalHandler).once('SIGTERM', this.#signalHandler);
    }
  }

  #shutdown(mode: 'error' | 'manual' | 'complete', errorMessage?: string): void {
    if (this.#shuttingDown) {
      return;
    }

    this.#shuttingDown = true;
    switch (mode) {
      case 'manual': {
        log.error('Shutting down manually');
        process.exitCode = 2;
        break;
      }
      case 'error': {
        process.exitCode = 1;
        if (errorMessage) {
          log.error('Shutting down due to failure', errorMessage, { phase: 'error' });
        }
        break;
      }
    }

    process.removeListener('SIGINT', this.#signalHandler);
    process.removeListener('SIGTERM', this.#signalHandler);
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
        const normalizedFile = path.relative(this.#state.manifest.workspace.path, result.sourceFile);
        for (const diagnostic of result.diagnostics) {
          failures += 1;
          log.error(`ERROR ${importName}:${diagnostic.line}:${diagnostic.column} -- ${diagnostic.message}`, [], {
            phase: 'error',
            file: normalizedFile
          });
        }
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

    this.#state.updateManifestInMemory(events);
    await this.#state.ensureDependencies();

    const deleteEvents = events.filter(event => event.action === 'delete');
    const createOrUpdateEvents = events.filter(event => event.action !== 'delete');
    const affected = new Set(createOrUpdateEvents.map(event => event.entry.sourceFile));

    for (const deleteEvent of deleteEvents) {
      this.#state.getImporters(deleteEvent.entry.sourceFile).forEach(importer => affected.add(importer));
      if (this.#state.removeSource(deleteEvent.entry.sourceFile)) {
        log.info(`Removed ${deleteEvent.entry.sourceFile}, ${deleteEvent.entry.outputFile}`);
      }
    }
    deleteEvents.forEach(deleteEvent => affected.delete(deleteEvent.entry.sourceFile));

    for await (const result of this.#state.compileAffectedFiles([...affected])) {
      const normalizedFile = path.relative(this.#state.manifest.workspace.path, result.sourceFile);
      if (result.diagnostics.length) {
        log.error('Compilation failed', `${result.sourceFile}: ${result.diagnostics.length} errors found`, {
          phase: 'failure',
          file: normalizedFile
        });
        for (const diagnostic of result.diagnostics) {
          log.error(`ERROR ${result.sourceFile}:${diagnostic.line}:${diagnostic.column} -- ${diagnostic.message}`, [], {
            phase: 'error',
            file: normalizedFile
          });
        }
      } else {
        log.info(`Compiled ${result.sourceFile}`);
      }
    }

    await this.#state.writeBatchManifests(events);
  }

  /**
   * Run the compiler
   */
  async run(): Promise<boolean> {
    log.debug('Compilation started');
    log.debug(`Compiler loaded: ${this.#deltaEvents.length} files changed`);

    const deleteEvents = this.#deltaEvents.filter(event => event.type === 'delete');
    const createOrUpdateEvents = this.#deltaEvents.filter(event => event.type !== 'delete');

    if (deleteEvents.length) {
      for (const deleteEvent of deleteEvents) {
        if (this.#state.removeSource(deleteEvent.sourceFile, deleteEvent.outputFile)) {
          log.info(`Purging deleted output ${deleteEvent.sourceFile}`);
        }
      }
    }

    const metrics: CompileEmitEvent[] = [];
    const isCompilerChanged = createOrUpdateEvents.some(event => this.#state.isCompilerFile(event.sourceFile));
    const changedFiles = isCompilerChanged ? this.#state.getAllFiles() : createOrUpdateEvents.map(event => event.sourceFile);

    if (this.#watcher && !this.#shutdownSignal.aborted) {
      await this.#watcher.start();
    }

    if (changedFiles.length) {
      for await (const event of this.emit(changedFiles)) {
        metrics.push(event);
      }
      if (this.#shutdownSignal.aborted) {
        log.debug('Compilation aborted');
      } else if (this.#state.hasErrors()) {
        const sortedFailures = this.#state.getAllErrors().sort((a, b) => a[0].localeCompare(b[0]));
        log.error(
          'Compilation failed',
          ['', sortedFailures.flatMap(([file, count]) => `- ${file}: ${count} errors found`)].flat(3).join('\n'),
          { phase: 'failure' }
        );
      } else {
        log.debug('Compilation succeeded');
      }
    }

    if (changedFiles.length || deleteEvents.length || !this.#state.hasManifestOnDisk()) {
      await this.#state.rebuildManifests(!!this.#watch && !this.#state.hasErrors());

      if (this.#state.hasErrors() && !this.#watch) {
        this.#shutdown('error', `Compilation failed with ${this.#state.failureCount} errors`);
        return false;
      }
    }

    if (process.env.TRV_BUILD === 'debug' && metrics.length) {
      this.logStatistics(metrics);
    }

    if (this.#watcher && !this.#shutdownSignal.aborted) {
      await this.#state.getProgram();
      log.info('Watch is ready');
      void this.#state.ensureDependencies(this.#shutdownSignal, true);

      try {
        await this.#watcher.watchBatch(batch => this.#onWatchBatch(batch));
      } catch (error) {
        if (error instanceof CompilerReset) {
          this.#shutdown('complete');
          throw error;
        }
        if (error instanceof Error) {
          this.#shutdown('error', error.message);
          return false;
        }
      }
    }

    log.debug('Compiler process shutdown');
    this.#shutdown('complete');
    return !this.#state.hasErrors();
  }
}
