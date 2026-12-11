import fs from 'node:fs';

import type { CompilerHost, CompilerOptions, Program, ScriptTarget, SourceFile } from 'typescript';

import {
  type DeltaEvent,
  type ManifestIndex,
  type ManifestModule,
  ManifestModuleUtil,
  type ManifestRoot,
  ManifestUtil,
  path
} from '@travetto/manifest';
import type { TransformerManager } from '@travetto/transformer';

import { CommonUtil } from './common.ts';
import { IpcLog as log } from './log.ts';
import { tsProxy as ts, tsProxyInit } from './ts-proxy.ts';
import type { CompileStateEntry, CompilerDiagnosticItem, CompilerWatchEvent } from './types.ts';
import { CompilerUtil } from './util.ts';
import { WorkspaceLinkUtil } from './workspace-links.ts';

export class CompilerState implements CompilerHost {
  static async get(idx: ManifestIndex, watch = false): Promise<CompilerState> {
    return new CompilerState().init(idx, watch);
  }

  #failures = new Map<string, number>();
  #outputPath: string;
  #tscWorkspacePath: string;
  #typingsPath: string;
  #sourceFiles = new Set<string>();
  #sourceDirectory = new Map<string, string>();
  #sourceToEntry = new Map<string, CompileStateEntry>();

  #sourceContents = new Map<string, string | undefined>();
  #sourceFileObjects = new Map<string, SourceFile>();

  #fileToDependencies = new Map<string, Set<string>>();
  #fileToImporters = new Map<string, Set<string>>();
  #fileToReExporters = new Map<string, Set<string>>();

  #manifestIndex: ManifestIndex;
  #manifest: ManifestRoot;
  #modules: ManifestModule[];
  #transformerManager: TransformerManager;
  #compilerOptions: CompilerOptions;
  #program: Program;
  #watch = false;
  #dependenciesPromise?: Promise<void>;

  #readFile(sourceFile: string): string | undefined {
    const location = this.#sourceToEntry.get(sourceFile)?.sourceFile ?? sourceFile;
    try {
      return ts.sys.readFile(location, 'utf8');
    } catch {
      try {
        return fs.readFileSync(location, 'utf8');
      } catch {}
    }
    return undefined;
  }

  #fileExists(location: string): boolean {
    try {
      return ts.sys.fileExists(location);
    } catch {
      return fs.existsSync(location);
    }
  }

  #directoryExists(location: string): boolean {
    try {
      return ts.sys.directoryExists(location);
    } catch {
      return fs.existsSync(location);
    }
  }

  async #initCompilerOptions(): Promise<CompilerOptions> {
    const tsconfigFile = CommonUtil.resolveWorkspace(this.#manifest, 'tsconfig.json');
    if (!ts.sys.fileExists(tsconfigFile)) {
      this.writeFile(tsconfigFile, JSON.stringify({ extends: '@travetto/compiler/tsconfig.trv.json' }, null, 2));
    }

    const { options } = ts.parseJsonSourceFileConfigFileContent(
      ts.readJsonConfigFile(tsconfigFile, ts.sys.readFile),
      ts.sys,
      this.#manifest.workspace.path
    );

    return {
      ...options,
      noEmit: false,
      allowJs: true,
      sourceRoot: this.#manifest.workspace.path,
      rootDir: this.#manifest.workspace.path,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      outDir: WorkspaceLinkUtil.getOutputDirectory(this.#tscWorkspacePath),
      declarationDir: WorkspaceLinkUtil.getTypesDirectory(this.#tscWorkspacePath)
    };
  }

  async init(idx: ManifestIndex, watch = false): Promise<this> {
    this.#watch = watch;
    this.#manifestIndex = idx;
    this.#manifest = idx.manifest;
    this.#outputPath = path.resolve(this.#manifest.workspace.path, this.#manifest.build.outputFolder);
    this.#tscWorkspacePath = path.resolve(this.#manifest.workspace.path, this.#manifest.build.tscWorkspace);
    this.#typingsPath = path.resolve(this.#manifest.workspace.path, this.#manifest.build.typesFolder);

    this.#modules = Object.values(this.#manifest.modules);

    // Register all inputs
    for (const module of this.#modules) {
      const base = module?.files ?? {};
      const files = [
        ...(base.bin ?? []),
        ...(base.src ?? []),
        ...(base.support ?? []),
        ...(base.doc ?? []),
        ...(base.test ?? []),
        ...(base.$transformer ?? []),
        ...(base.$index ?? []),
        ...(base.$package ?? [])
      ];
      for (const [file, type] of files) {
        if (ManifestModuleUtil.isSourceType(type)) {
          this.registerInput(module, file);
        }
      }
    }
    return this;
  }

  async initializeTypescript(): Promise<void> {
    await tsProxyInit();
    this.#compilerOptions = await this.#initCompilerOptions();
    const { TransformerManager } = await import('@travetto/transformer');
    this.#transformerManager ??= await TransformerManager.create(this.#manifestIndex);
  }

  get manifest(): ManifestRoot {
    return this.#manifestIndex.manifest;
  }

  hasManifestOnDisk(): boolean {
    const manifestLocation = ManifestUtil.getManifestLocation(this.manifest, this.manifest.main.name);
    return fs.existsSync(path.resolve(manifestLocation, 'manifest.json'));
  }

  get manifestIndex(): ManifestIndex {
    return this.#manifestIndex;
  }

  resolveOutputFile(file: string): string {
    return path.resolve(this.#manifest.workspace.path, this.#manifest.build.outputFolder, file);
  }

  getArbitraryInputFile(): string {
    const randomSource = this.#manifestIndex.getWorkspaceModules().filter(module => module.files.src?.length)[0].files.src[0].sourceFile;

    return this.getBySource(randomSource)!.sourceFile;
  }

  async getProgram(force = false): Promise<Program> {
    if (force || !this.#program) {
      await this.initializeTypescript();
      this.#program = ts.createProgram({
        rootNames: this.getAllFiles(),
        host: this,
        options: this.#compilerOptions,
        oldProgram: this.#program
      });
      this.#transformerManager.init(this.#program.getTypeChecker());

      await CommonUtil.queueMacroTask();
    }
    return this.#program;
  }

  #getDeclarationFile(sourceFile: string, entry: CompileStateEntry, type: 'ts' | 'typings'): string {
    if (type === 'typings') {
      return entry.outputFile.replace(this.#outputPath, this.#typingsPath);
    }
    const extension = sourceFile.endsWith('.mts') ? '.d.mts' : sourceFile.endsWith('.cts') ? '.d.cts' : ManifestModuleUtil.TYPINGS_EXT;
    if (!sourceFile.startsWith(`${this.#manifest.workspace.path}/`)) {
      return `${ManifestModuleUtil.withoutOutputExtension(entry.outputFile)}${extension}`.replace(this.#outputPath, this.#typingsPath);
    }
    const relativeSource = path.relative(this.#manifest.workspace.path, sourceFile);
    return `${WorkspaceLinkUtil.getTypesDirectory(this.#tscWorkspacePath)}/${ManifestModuleUtil.withoutSourceExtension(relativeSource)}${extension}`;
  }

  #resolveExternalOutputFile(outputFile: string, emittedPath: string): string {
    const isMap = emittedPath.endsWith(ManifestModuleUtil.MAP_EXT);
    if (ManifestModuleUtil.isTypingsWithMapFile(emittedPath)) {
      return `${ManifestModuleUtil.withoutOutputExtension(outputFile)}${ManifestModuleUtil.TYPINGS_EXT}${isMap ? ManifestModuleUtil.MAP_EXT : ''}`.replace(
        this.#outputPath,
        this.#typingsPath
      );
    }
    return isMap ? `${outputFile}${ManifestModuleUtil.MAP_EXT}` : outputFile;
  }

  #resolveWorkspaceDependency(specifierText: string, sourceFile: string): string | undefined {
    if (specifierText.startsWith('.')) {
      const candidate = path.resolve(path.dirname(sourceFile), specifierText);
      if (this.#sourceToEntry.has(candidate)) {
        return candidate;
      }
    } else {
      const indexed = this.#manifestIndex.getFromImport(specifierText) ?? this.#manifestIndex.getFromImport(`${specifierText}/__index__`);
      if (indexed && this.#sourceToEntry.has(indexed.sourceFile)) {
        return indexed.sourceFile;
      }
    }
    const resolved = ts.resolveModuleName(specifierText, sourceFile, this.#compilerOptions, this);
    return resolved.resolvedModule?.resolvedFileName;
  }

  #updateFileDependencies(sourceFile: string, program?: Program): void {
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
      for (const statement of tsSourceFile.statements) {
        if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
          const specifier = statement.moduleSpecifier;
          if (specifier && ts.isStringLiteral(specifier)) {
            const resolvedFileName = this.#resolveWorkspaceDependency(specifier.text, sourceFile);
            if (resolvedFileName && this.#sourceToEntry.get(resolvedFileName)?.module.workspace && resolvedFileName !== sourceFile) {
              nextDependencies.add(resolvedFileName);
              this.#fileToImporters.getOrInsert(resolvedFileName, new Set()).add(sourceFile);
              if (ts.isExportDeclaration(statement)) {
                this.#fileToReExporters.getOrInsert(resolvedFileName, new Set()).add(sourceFile);
              }
            }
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
      case 'package-json': {
        const text = this.readFile(sourceFile)!;
        const finalText = CompilerUtil.rewritePackageJSON(this.#manifest, text);
        this.writeFile(output, finalText, false);
        this.writeFile(output.replace(this.#outputPath, this.#typingsPath), finalText, false);
        break;
      }
      case 'js':
        this.writeFile(output, this.readFile(sourceFile)!);
        break;
      case 'typings': {
        this.writeFile(output.replace(this.#outputPath, this.#typingsPath), this.readFile(sourceFile)!, false);
        break;
      }
      case 'ts': {
        let program = await this.getProgram(needsNewProgram);
        let tsSourceFile = program.getSourceFile(sourceFile);
        if (!tsSourceFile && this.#sourceFiles.has(sourceFile)) {
          program = await this.getProgram(true);
          tsSourceFile = program.getSourceFile(sourceFile);
        }
        if (!tsSourceFile) {
          return;
        }
        const outputDirectoryPrefix = `${WorkspaceLinkUtil.getOutputDirectory(this.#tscWorkspacePath)}/`;
        const typesDirectoryPrefix = `${WorkspaceLinkUtil.getTypesDirectory(this.#tscWorkspacePath)}/`;
        try {
          program.emit(
            tsSourceFile,
            (fileName, text, writeByteOrderMark) => {
              const normalizedFileName = path.toPosix(fileName);
              const targetFile =
                normalizedFileName.startsWith(outputDirectoryPrefix) || normalizedFileName.startsWith(typesDirectoryPrefix)
                  ? fileName
                  : this.#resolveExternalOutputFile(entry.outputFile, fileName);
              this.writeFile(targetFile, text, writeByteOrderMark);
            },
            undefined,
            false,
            this.#transformerManager.get()
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : `${error}`;
          this.#failures.set(sourceFile, 1);
          return [{ line: 1, column: 1, message }];
        }
        if (this.#watch) {
          this.#updateFileDependencies(sourceFile, program);
        }
        const isExternalSource = !sourceFile.startsWith(`${this.#manifest.workspace.path}/`);
        const diagnostics: CompilerDiagnosticItem[] = [];
        const rawDiagnostics = [
          ...program.getSemanticDiagnostics(tsSourceFile),
          ...program.getSyntacticDiagnostics(tsSourceFile),
          ...program.getDeclarationDiagnostics(tsSourceFile)
        ].filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error);

        for (const diagnostic of rawDiagnostics) {
          const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
          if (
            (isExternalSource && message.includes("is not under 'rootDir'")) ||
            message.includes("does not exist on type 'EnvDataCombinedType'") ||
            message.startsWith('Could not find a declaration file for module') ||
            message.startsWith("Cannot find module '@travetto") ||
            message.startsWith("This JSX tag requires the module path '@travetto") ||
            message.startsWith("JSX element implicitly has type 'any'")
          ) {
            continue;
          }
          let line = 1;
          let column = 1;
          if (diagnostic.file && diagnostic.start !== undefined) {
            const position = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
            line = position.line + 1;
            column = position.character + 1;
          }
          diagnostics.push({ line, column, message });
        }
        if (diagnostics.length) {
          this.#failures.set(sourceFile, diagnostics.length);
        }
        return diagnostics;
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
            // Barrel re-exports keep identical `.d.ts` text (`export * from ...`), so forward declaration changes through them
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

  hasErrors(sourceFile?: string): boolean {
    return sourceFile ? this.#failures.has(sourceFile) : this.#failures.size > 0;
  }

  getAllErrors(): [file: string, count: number][] {
    return [...this.#failures.entries()];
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
    const relativeOutput = `${module.outputFolder}/${moduleFile}`;
    const sourceFile = path.resolve(this.#manifest.workspace.path, relativeSource);
    const sourceFolder = path.dirname(sourceFile);
    const outputFile = path.resolve(this.#outputPath, ManifestModuleUtil.withOutputExtension(relativeOutput));

    const entry: CompileStateEntry = {
      sourceFile,
      outputFile,
      module,
      import: `${module.name}/${moduleFile}`,
      moduleFile
    };

    this.#sourceFiles.add(sourceFile);
    this.#sourceToEntry.set(sourceFile, entry);
    this.#sourceDirectory.set(sourceFolder, sourceFolder);

    return entry;
  }

  checkIfSourceChanged(sourceFile: string): boolean {
    const contents = this.#readFile(sourceFile);
    if (contents === undefined) {
      return false;
    }
    const previousContents = this.#sourceContents.get(sourceFile);
    if (contents.length === 0 && (previousContents?.length ?? 0) > 0) {
      return false; // Ignore transient empty file on save
    }
    const changed = previousContents !== contents;
    if (changed) {
      this.#sourceContents.set(sourceFile, contents);
      this.#sourceFileObjects.delete(sourceFile);
    }
    return changed;
  }

  resetSource(sourceFile: string): void {
    this.#sourceContents.delete(sourceFile);
    this.#sourceFileObjects.delete(sourceFile);
  }

  /**
   * Get direct importers of a source file
   */
  getImporters(sourceFile: string): string[] {
    return [...(this.#fileToImporters.get(sourceFile) ?? [])];
  }

  /**
   * Remove a deleted delta entry from compiler tracking and disk
   */
  removeDelta(event: DeltaEvent): boolean {
    const module = this.#manifestIndex.getModule(event.module);
    const outputFile = module ? this.resolveOutputFile(`${module.outputFolder}/${event.file}${ManifestModuleUtil.OUTPUT_EXT}`) : undefined;
    return this.removeSource(event.sourceFile, outputFile);
  }

  /**
   * Remove a source file from compiler tracking and delete its related output files from disk
   */
  removeSource(sourceFile: string, outputFile?: string): boolean {
    this.#failures.delete(sourceFile);
    const entry = this.#sourceToEntry.get(sourceFile);

    this.#sourceFileObjects.delete(sourceFile);
    this.#sourceContents.delete(sourceFile);
    this.#sourceToEntry.delete(sourceFile);
    this.#sourceFiles.delete(sourceFile);

    this.#updateFileDependencies(sourceFile);

    const targetOutput = entry?.outputFile ?? outputFile;
    if (!targetOutput) {
      return false;
    }

    let removed = false;
    for (const output of CompilerUtil.getEmittedOutputs(targetOutput)) {
      if (fs.existsSync(output)) {
        fs.rmSync(output, { force: true });
        removed = true;
      }
      const typingsOutput = output.replace(this.#outputPath, this.#typingsPath);
      if (fs.existsSync(typingsOutput)) {
        fs.rmSync(typingsOutput, { force: true });
        removed = true;
      }
    }

    return !!entry || removed;
  }

  getAllFiles(): string[] {
    return [...this.#sourceFiles];
  }

  /* Start Compiler Host */
  getCanonicalFileName(file: string): string {
    return file;
  }
  getCurrentDirectory(): string {
    return this.#manifest.workspace.path;
  }
  getDefaultLibFileName(options: CompilerOptions): string {
    return ts.getDefaultLibFileName(options);
  }
  getNewLine(): string {
    return ts.sys.newLine;
  }
  useCaseSensitiveFileNames(): boolean {
    return ts.sys.useCaseSensitiveFileNames;
  }
  getDefaultLibLocation(): string {
    return path.dirname(ts.getDefaultLibFilePath(this.#compilerOptions));
  }

  realpath(sourceFile: string): string {
    try {
      return path.toPosix(fs.realpathSync(sourceFile));
    } catch {
      return sourceFile;
    }
  }

  fileExists(sourceFile: string): boolean {
    return this.#sourceToEntry.has(sourceFile) || this.#fileExists(sourceFile);
  }

  directoryExists(sourceDirectory: string): boolean {
    return this.#sourceDirectory.has(sourceDirectory) || this.#directoryExists(sourceDirectory);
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
      log.debug('Updating manifest', [{ module: moduleName, events: events.length }]);
      await ManifestUtil.writeManifest(moduleManifest);
    }

    if (compilerEvents.some(event => ManifestModuleUtil.getFileType(event.moduleFile) === 'package-json')) {
      await this.syncWorkspaceOutputs();
    }
  }

  /**
   * Synchronize .trv/tsc-workspace/{js,types} mirrored workspace symlinks into output and typings trees
   */
  async syncWorkspaceOutputs(manifest: ManifestRoot = this.#manifest): Promise<void> {
    await WorkspaceLinkUtil.syncWorkspaceOutputs(manifest, this.#outputPath, this.#tscWorkspacePath, this.#typingsPath);
  }

  /**
   * Rebuild and write workspace and dependent manifests after initial compilation
   */
  async rebuildManifests(reload = false): Promise<void> {
    const manifest = await ManifestUtil.buildManifest(this.#manifestIndex.manifest);
    await this.syncWorkspaceOutputs(manifest);
    await ManifestUtil.writeManifest(manifest);
    await ManifestUtil.writeDependentManifests(manifest);
    if (reload) {
      this.#manifestIndex.reinit();
      this.#manifest = this.#manifestIndex.manifest;
    }
  }

  writeFile(outputFile: string, text: string, writeByteOrderMark?: boolean): void {
    try {
      ts.sys.writeFile(outputFile, text, writeByteOrderMark);
    } catch {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.writeFileSync(outputFile, text, 'utf8');
    }
  }

  readFile(sourceFile: string): string | undefined {
    const contents = this.#sourceContents.get(sourceFile) ?? this.#readFile(sourceFile);
    this.#sourceContents.set(sourceFile, contents);
    return contents;
  }

  getSourceFile(sourceFile: string, language: ScriptTarget, onError?: unknown, shouldCreateNewSourceFile?: boolean): SourceFile {
    if (shouldCreateNewSourceFile) {
      this.#sourceFileObjects.delete(sourceFile);
    }
    return this.#sourceFileObjects.getOrInsertComputed(sourceFile, () => {
      const content = this.readFile(sourceFile) ?? '';
      return ts.createSourceFile(sourceFile, content, language);
    });
  }
}
