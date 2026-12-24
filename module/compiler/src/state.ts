import fs from 'node:fs';

import type * as ts from 'typescript/ast';
import type * as tss from 'typescript/sync';

import {
  type ManifestContext,
  type ManifestIndex,
  type ManifestModule,
  ManifestModuleUtil,
  type ManifestRoot,
  ManifestUtil,
  path
} from '@travetto/manifest';

import { CommonUtil } from './common.ts';
import { CompilerEmitUtil } from './emit.ts';
import { debug } from './log.ts';
import { CompilerProgram } from './program.ts';
import type { CompileStateEntry, CompilerDiagnosticItem, CompilerWatchEvent, CompilerWatchOptions } from './types.ts';
import { CompilerUtil } from './util.ts';

export class CompilerState {
  static async get(idx: ManifestIndex, watch = false, noEmit = false): Promise<CompilerState> {
    return new CompilerState().init(idx, watch, noEmit);
  }

  #failures = new Map<string, number>();
  #sourceFiles = new Set<string>();
  #sourceToEntry = new Map<string, CompileStateEntry>();

  #sourceContents = new Map<string, string | undefined>();

  #fileToDependencies = new Map<string, Set<string>>();
  #fileToImporters = new Map<string, Set<string>>();
  #fileToReExporters = new Map<string, Set<string>>();

  #manifestIndex: ManifestIndex;
  #manifest: ManifestRoot;
  #modules: ManifestModule[];
  #tsProgram: CompilerProgram;
  #watch = false;
  #noEmit = false;
  #dependenciesPromise?: Promise<void>;

  #readFile(sourceFile: string): string | undefined {
    const location = this.#sourceToEntry.get(sourceFile)?.sourceFile ?? sourceFile;
    try {
      return fs.readFileSync(location, 'utf8');
    } catch {}
    return undefined;
  }

  #writeFile(location: string, text: string): void {
    fs.mkdirSync(path.dirname(location), { recursive: true });
    fs.writeFileSync(location, text, 'utf8');
    if (/[\\/]dist[\\/]bin[\\/][^\\/]+\.js$/.test(location)) {
      fs.chmodSync(location, 0o755);
    }
  }
  #fileExists(location: string): boolean {
    return fs.existsSync(location);
  }

  async init(idx: ManifestIndex, watch = false, noEmit = false): Promise<this> {
    this.#watch = watch;
    this.#noEmit = noEmit;
    this.#manifestIndex = idx;
    this.#manifest = idx.manifest;
    this.#tsProgram = new CompilerProgram(this.#manifestIndex, { noEmit });

    this.#modules = Object.values(this.#manifest.modules);

    for (const module of this.#modules) {
      if (!module.workspace) {
        continue;
      }
      const base = module?.files ?? {};
      const files = [
        ...(base.bin ?? []),
        ...(base.src ?? []),
        ...(base.support ?? []),
        ...(base.doc ?? []),
        ...(base.test ?? []),
        ...(base.$transformer ?? []),
        ...(base.$index ?? [])
      ];
      for (const [file, type] of files) {
        if (ManifestModuleUtil.isSourceType(type)) {
          this.registerInput(module, file);
        }
      }
    }
    this.#tsProgram.clearNotifications();
    return this;
  }

  async initializeTypescript(): Promise<void> {
    await this.#tsProgram.initialize();
  }

  dispose(): void {
    this.#tsProgram.dispose();
  }

  get manifest(): ManifestRoot {
    return this.#manifestIndex.manifest;
  }

  hasManifestOnDisk(): boolean {
    return fs.existsSync(ManifestUtil.getManifestLocation(this.manifest, this.manifest.main.name));
  }

  get manifestIndex(): ManifestIndex {
    return this.#manifestIndex;
  }

  getArbitraryInputFile(): string {
    const randomSource = this.#manifestIndex.getWorkspaceModules().filter(module => module.files.src?.length)[0].files.src[0].sourceFile;

    return this.getBySource(randomSource)!.sourceFile;
  }

  async getProgram(force = false): Promise<tss.Program> {
    return this.#tsProgram.getProgram(() => this.getAllFiles(), force);
  }

  #resolveEmittedFilePath(entry: CompileStateEntry, emittedPath: string): { outputLocation: string } {
    return CompilerUtil.resolveEmittedFilePath(entry.outputFile, emittedPath);
  }

  #getDeclarationFile(sourceFile: string, entry: CompileStateEntry, type: 'ts' | 'typings'): string {
    if (type === 'typings') {
      return entry.outputFile;
    }
    const extension = sourceFile.endsWith('.mts') ? '.d.mts' : sourceFile.endsWith('.cts') ? '.d.cts' : ManifestModuleUtil.TYPINGS_EXT;
    return `${ManifestModuleUtil.withoutOutputExtension(entry.outputFile)}${extension}`;
  }
  #resolveWorkspaceDependency(
    specifierText: string,
    specifierNode: ts.StringLiteral,
    sourceFile: string,
    tsSourceFile: ts.SourceFile,
    program: tss.Program
  ): string | undefined {
    if (specifierText.startsWith('.')) {
      const candidate = path.resolve(path.dirname(sourceFile), specifierText);
      if (this.#sourceToEntry.has(candidate)) {
        return candidate;
      }
    } else {
      const indexed = this.#manifestIndex.getFromImport(specifierText) ?? this.#manifestIndex.getFromImport(`${specifierText}/index`);
      if (indexed && this.#sourceToEntry.has(indexed.sourceFile)) {
        return indexed.sourceFile;
      }
    }
    const resolved = program.getResolvedModuleFromModuleSpecifier(specifierNode, tsSourceFile.fileName);
    return resolved?.resolvedFileName;
  }

  #updateFileDependencies(sourceFile: string, program?: tss.Program): void {
    const previousDependencies = this.#fileToDependencies.get(sourceFile);
    if (previousDependencies) {
      for (const dependency of previousDependencies) {
        this.#fileToImporters.get(dependency)?.delete(sourceFile);
        this.#fileToReExporters.get(dependency)?.delete(sourceFile);
      }
      this.#fileToDependencies.delete(sourceFile);
    }
    if (!program) {
      return;
    }

    if (!this.#sourceToEntry.get(sourceFile)?.module.workspace) {
      return;
    }

    const nextDependencies = new Set<string>();
    const tsSourceFile = program.getSourceFile(sourceFile);
    if (tsSourceFile) {
      for (const { specifier, isExport } of CompilerEmitUtil.extractModuleSpecifiers(tsSourceFile)) {
        const resolvedFileName = this.#resolveWorkspaceDependency(specifier.text, specifier, sourceFile, tsSourceFile, program);
        if (resolvedFileName && this.#sourceToEntry.get(resolvedFileName)?.module.workspace && resolvedFileName !== sourceFile) {
          nextDependencies.add(resolvedFileName);
          this.#fileToImporters.getOrInsert(resolvedFileName, new Set()).add(sourceFile);
          if (isExport) {
            this.#fileToReExporters.getOrInsert(resolvedFileName, new Set()).add(sourceFile);
          }
        }
      }
    }
    this.#fileToDependencies.set(sourceFile, nextDependencies);
  }

  /**
   * Populate dependency graph for tracked workspace TypeScript source files not yet analyzed
   */
  ensureDependencies(signal?: AbortSignal, defer = false): Promise<void> {
    return (this.#dependenciesPromise ??= this.#populateDependencies(signal, defer));
  }

  async #populateDependencies(signal?: AbortSignal, defer = false): Promise<void> {
    const program = await this.getProgram();
    if (defer) {
      await CommonUtil.queueMacroTask();
    }
    for (const sourceFile of this.#sourceFiles) {
      if (signal?.aborted) {
        return;
      }
      if (this.#fileToDependencies.has(sourceFile) || !program.getSourceFile(sourceFile)) {
        continue;
      }
      const entry = this.#sourceToEntry.get(sourceFile);
      if (entry?.module.workspace && ManifestModuleUtil.getFileType(entry.moduleFile) === 'ts') {
        this.#updateFileDependencies(sourceFile, program);
      }
    }
  }

  async compileSourceFile(sourceFile: string, needsNewProgram = false): Promise<CompilerDiagnosticItem[] | undefined> {
    const entry = this.#sourceToEntry.get(sourceFile);
    const output = entry?.outputFile;
    if (!output || !entry) {
      return;
    }

    this.#failures.delete(sourceFile);

    switch (ManifestModuleUtil.getFileType(entry.moduleFile)) {
      case 'js':
        if (!this.#noEmit && output !== sourceFile) {
          this.writeFile(output, this.readFile(sourceFile)!);
        }
        break;
      case 'typings': {
        const { outputLocation } = this.#resolveEmittedFilePath(entry, output);
        if (!this.#noEmit && outputLocation !== sourceFile) {
          this.writeFile(outputLocation, this.readFile(sourceFile)!);
        }
        break;
      }
      case 'ts': {
        try {
          const result = await this.#tsProgram.withProgram(
            () => this.getAllFiles(),
            needsNewProgram,
            async program => {
              let activeProgram = program;
              let tsSourceFile = activeProgram.getSourceFile(sourceFile);
              if (!tsSourceFile && this.#sourceFiles.has(sourceFile)) {
                this.#tsProgram.markRootFilesDirty();
                activeProgram = await this.getProgram(true);
                tsSourceFile = activeProgram.getSourceFile(sourceFile);
              }
              if (!tsSourceFile) {
                return;
              }
              const transformed = this.#noEmit ? tsSourceFile : this.#tsProgram.transformerManager.transform(tsSourceFile);
              const emitted = CompilerEmitUtil.emitSourceFile({
                api: this.#tsProgram.api,
                program: activeProgram,
                sourceFile: tsSourceFile,
                transformed,
                compilerOptions: this.#tsProgram.compilerOptions,
                outputFile: output,
                workspacePath: this.#manifest.workspace.path,
                checkOnly: this.#noEmit
              });
              return { emitted, program: activeProgram };
            }
          );
          if (!result) {
            return;
          }
          const skipEmit = this.#noEmit || (result.emitted.diagnostics.length > 0 && this.#tsProgram.getNoEmitOnError());
          if (!skipEmit) {
            for (const item of result.emitted.outputs) {
              this.writeFile(item.outputLocation, item.text);
            }
          }

          if (this.#watch && !this.#noEmit) {
            this.#updateFileDependencies(sourceFile, result.program);
          }

          if (result.emitted.diagnostics.length) {
            this.#failures.set(sourceFile, result.emitted.diagnostics.length);
          }
          return result.emitted.diagnostics;
        } catch (error) {
          const message = error instanceof Error ? error.message : `${error}`;
          this.#failures.set(sourceFile, 1);
          return [{ line: 1, column: 1, message }];
        }
      }
    }
  }

  async *compileAffectedFiles(
    changedFiles: string[]
  ): AsyncGenerator<{ sourceFile: string; diagnostics: CompilerDiagnosticItem[]; duration: number }> {
    const queue = new Set<string>(changedFiles);
    for (const failedFile of this.#failures.keys()) {
      queue.add(failedFile);
    }

    const processed = new Set<string>();
    const propagatedDeclarationChanges = new Set<string>();
    let needsNewProgram = true;

    for (const file of queue) {
      if (processed.has(file)) {
        continue;
      }
      processed.add(file);

      const start = Date.now();
      const entry = this.#sourceToEntry.get(file);
      const moduleFile = entry?.moduleFile ?? file;
      const type = ManifestModuleUtil.getFileType(moduleFile);
      if (type !== 'ts' && type !== 'typings') {
        const diagnostics = (await this.compileSourceFile(file)) ?? [];
        yield { sourceFile: file, diagnostics, duration: Date.now() - start };
      } else {
        const declarationFile = this.#watch && entry ? this.#getDeclarationFile(file, entry, type) : undefined;
        const previousDeclaration = declarationFile ? this.#readFile(declarationFile) : undefined;
        const diagnostics = (await this.compileSourceFile(file, type === 'ts' && needsNewProgram)) ?? [];
        if (type === 'ts') {
          needsNewProgram = false;
        }
        yield { sourceFile: file, diagnostics, duration: Date.now() - start };

        const declarationChanged = !!declarationFile && this.#readFile(declarationFile) !== previousDeclaration;
        if (declarationChanged || propagatedDeclarationChanges.has(file)) {
          const propagationQueue = [file];
          while (propagationQueue.length) {
            const current = propagationQueue.shift()!;
            for (const importer of this.#fileToImporters.get(current) ?? []) {
              if (!processed.has(importer)) {
                queue.add(importer);
              }
            }
            for (const reExporter of this.#fileToReExporters.get(current) ?? []) {
              if (!propagatedDeclarationChanges.has(reExporter)) {
                propagatedDeclarationChanges.add(reExporter);
                propagationQueue.push(reExporter);
              }
              if (!processed.has(reExporter)) {
                queue.add(reExporter);
              }
            }
          }
        }
      }
    }
  }

  /**
   * Type-check all program files in bulk without emitting outputs or updating manifests
   */
  async checkAllFiles(): Promise<CompilerDiagnosticItem[]> {
    this.#failures.clear();
    const diagnostics = await this.#tsProgram.withProgram(
      () => this.getAllFiles(),
      this.#watch,
      program => CompilerEmitUtil.collectProgramDiagnostics(this.#tsProgram.api, program)
    );
    const countsByFile = new Map<string, number>();
    for (const diagnostic of diagnostics) {
      const file = diagnostic.raw?.fileName ?? '<program>';
      countsByFile.set(file, (countsByFile.get(file) ?? 0) + 1);
    }
    for (const [file, count] of countsByFile) {
      this.#failures.set(file, count);
    }
    return diagnostics;
  }

  /**
   * Return the active TypeScript FormatDiagnosticsHost for display formatting
   */
  getFormatDiagnosticsHost(): tss.FormatDiagnosticsHost {
    return this.#tsProgram.getFormatDiagnosticsHost();
  }

  /**
   * Return the workspace-relative output folder derived from tsconfig.json outDir
   */
  getOutputFolder(): string {
    return this.#tsProgram.getOutputFolder();
  }

  /**
   * Return whether noEmitOnError is enabled in tsconfig.json
   */
  getNoEmitOnError(): boolean {
    return this.#tsProgram.getNoEmitOnError();
  }

  /**
   * Return leaf watchOptions extracted from tsconfig.json
   */
  getWatchOptions(): CompilerWatchOptions {
    return this.#tsProgram.getWatchOptions();
  }

  hasErrors(sourceFile?: string): boolean {
    return sourceFile ? this.#failures.has(sourceFile) : this.#failures.size > 0;
  }

  getAllErrors(): [file: string, count: number][] {
    return [...this.#failures.entries()];
  }

  /**
   * Return the total active diagnostic error count across all failing files
   */
  getTotalErrorCount(): number {
    let total = 0;
    for (const count of this.#failures.values()) {
      total += count;
    }
    return total;
  }

  getFailedFiles(): string[] {
    return [...this.#failures.keys()];
  }

  get failureCount(): number {
    return this.#failures.size;
  }

  getBySource(sourceFile: string): CompileStateEntry | undefined {
    return this.#sourceToEntry.get(sourceFile);
  }

  isCompilerFile(file: string): boolean {
    const entry = this.getBySource(file);
    const type = entry ? ManifestModuleUtil.getFolderKey(entry.moduleFile) : undefined;
    return (
      ['src', 'support', 'bin', '$transformer', '$index'].includes(type!) &&
      ((entry?.moduleFile && ManifestModuleUtil.getFileRole(entry.moduleFile) === 'compile') ||
        entry?.module.roles.includes('compile') ||
        false)
    );
  }

  registerInput(module: ManifestModule, moduleFile: string): CompileStateEntry {
    const relativeSource = `${module.sourceFolder || '.'}/${moduleFile}`;
    const sourceFile = path.resolve(this.#manifest.workspace.path, relativeSource);
    const sourcePath = path.resolve(this.#manifest.workspace.path, module.sourceFolder);
    const outputPath = path.resolve(this.#manifest.workspace.path, module.outputFolder);
    const outputFile = ManifestModuleUtil.resolveInPlaceOutputFile(
      sourcePath,
      outputPath,
      ManifestModuleUtil.getFolderKey(moduleFile),
      moduleFile,
      ManifestModuleUtil.getFileType(moduleFile)
    );

    const entry: CompileStateEntry = {
      sourceFile,
      outputFile,
      module,
      import: `${module.name}/${moduleFile}`,
      moduleFile
    };

    if (!this.#sourceFiles.has(sourceFile)) {
      this.#sourceFiles.add(sourceFile);
      this.#tsProgram.markCreated(sourceFile);
    }
    this.#sourceToEntry.set(sourceFile, entry);

    return entry;
  }

  checkIfSourceChanged(sourceFile: string): boolean {
    const contents = this.#readFile(sourceFile);
    if (contents === undefined) {
      return false;
    }
    const previousContents = this.#sourceContents.get(sourceFile);
    if (contents.length === 0 && (previousContents?.length ?? 0) > 0) {
      return false;
    }
    const changed = previousContents !== contents;
    if (changed) {
      this.#sourceContents.set(sourceFile, contents);
      this.#tsProgram.markChanged(sourceFile);
    }
    return changed;
  }

  resetSource(sourceFile: string): void {
    this.#sourceContents.delete(sourceFile);
    this.#tsProgram.markChanged(sourceFile);
  }

  /**
   * Get direct importers of a source file
   */
  getImporters(sourceFile: string): string[] {
    return [...(this.#fileToImporters.get(sourceFile) ?? [])];
  }

  /**
   * Remove a source file from compiler tracking and delete its related output files from disk
   */
  removeSource(sourceFile: string, outputFile?: string): boolean {
    this.#failures.delete(sourceFile);
    const entry = this.#sourceToEntry.get(sourceFile);

    this.#sourceContents.delete(sourceFile);
    this.#sourceToEntry.delete(sourceFile);
    if (this.#sourceFiles.delete(sourceFile)) {
      this.#tsProgram.markDeleted(sourceFile);
    }

    this.#updateFileDependencies(sourceFile);

    const targetOutput = entry?.outputFile ?? outputFile;
    if (!targetOutput) {
      return false;
    }

    let removed = false;
    for (const output of CompilerUtil.getEmittedOutputs(targetOutput)) {
      if (output !== sourceFile && fs.existsSync(output)) {
        fs.rmSync(output, { force: true });
        removed = true;
      }
    }

    return !!entry || removed;
  }

  getAllFiles(): string[] {
    return [...this.#sourceFiles];
  }

  realpath(sourceFile: string): string {
    try {
      return path.toPosix(fs.realpathSync(sourceFile));
    } catch {
      return sourceFile;
    }
  }

  /**
   * Resolve or register an arbitrary workspace source file if it exists in a valid module folder
   */
  registerArbitraryFile(file: string): CompileStateEntry | undefined {
    const existing = this.getBySource(file);
    if (existing) {
      return existing;
    }
    const module = this.#manifestIndex.findModuleForArbitraryFile(file);
    if (module && this.#fileExists(file)) {
      const moduleFile = path.relative(path.resolve(this.#manifest.workspace.path, module.sourceFolder), file);
      if (ManifestModuleUtil.isValidModuleFile(moduleFile, module.main) && ManifestModuleUtil.isSourceType(moduleFile)) {
        return this.registerInput(module, moduleFile);
      }
    }
  }

  #applyManifestUpdates(manifest: ManifestRoot, events: CompilerWatchEvent[]): void {
    for (const { moduleFile, action, entry } of events) {
      ManifestUtil.updateManifest(manifest, entry.module.name, moduleFile, action);
    }
  }

  /**
   * Apply watch create/delete updates to the in-memory manifest index
   */
  updateManifestInMemory(compilerEvents: CompilerWatchEvent[]): void {
    const mutatingEvents = compilerEvents.filter(event => event.action !== 'update');
    if (!mutatingEvents.length) {
      return;
    }

    this.#applyManifestUpdates(this.#manifestIndex.manifest, mutatingEvents);
    this.#manifestIndex.init(this.#manifestIndex.manifest);
  }

  /**
   * Persist manifest updates on disk for affected dependent modules after a watch batch
   */
  async writeBatchManifests(compilerEvents: CompilerWatchEvent[]): Promise<void> {
    const eventsByModule = this.#manifestIndex.groupByLineage(
      compilerEvents.map(event => ({ item: event, module: event.entry.module.name })).filter(x => x.item.action !== 'update')
    );

    for (const [moduleName, events] of eventsByModule.entries()) {
      const moduleManifest = await this.#manifestIndex.resolveDependentManifest(moduleName);
      this.#applyManifestUpdates(moduleManifest, events);
      debug('Updating manifest', [{ module: moduleName, events: events.length }]);
      await ManifestUtil.writeManifest(moduleManifest);
    }
  }

  /**
   * Rebuild and write workspace and dependent manifests after initial compilation
   */
  async rebuildManifests(reload = false): Promise<void> {
    const context: ManifestContext = {
      ...this.#manifestIndex.manifest,
      build: {
        ...this.#manifestIndex.manifest.build,
        outputFolder: this.#tsProgram.getOutputFolder()
      }
    };
    const manifest = await ManifestUtil.buildManifest(context);
    await ManifestUtil.writeManifest(manifest);
    await ManifestUtil.writeDependentManifests(manifest);
    if (reload) {
      this.#manifestIndex.reinit();
      this.#manifest = this.#manifestIndex.manifest;
      this.#tsProgram.updateManifest(this.#manifest);
    }
  }

  writeFile(outputFile: string, text: string): void {
    this.#writeFile(outputFile, text);
  }

  readFile(sourceFile: string): string | undefined {
    const contents = this.#sourceContents.get(sourceFile) ?? this.#readFile(sourceFile);
    this.#sourceContents.set(sourceFile, contents);
    return contents;
  }
}
