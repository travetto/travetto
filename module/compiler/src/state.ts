import fs from 'node:fs';

import {
  type DeltaEvent,
  type ManifestIndex,
  type ManifestModule,
  ManifestModuleUtil,
  type ManifestRoot,
  ManifestUtil,
  path
} from '@travetto/manifest';
import { TransformerManager, ts } from '@travetto/transformer';

import { CommonUtil } from './common.ts';
import { IpcLog as log } from './log.ts';
import { AstPatcher } from './patcher.ts';
import type { CompileStateEntry, CompilerDiagnosticItem, CompilerWatchEvent } from './types.ts';
import { CompilerUtil } from './util.ts';

export class CompilerState {
  static async get(idx: ManifestIndex, watch = false): Promise<CompilerState> {
    return new CompilerState().init(idx, watch);
  }

  #failures = new Map<string, number>();
  #outputPath: string;
  #typingsPath: string;
  #sourceFiles = new Set<string>();
  #sourceToEntry = new Map<string, CompileStateEntry>();
  #outputToEntry = new Map<string, CompileStateEntry>();

  #sourceContents = new Map<string, string | undefined>();

  #pendingChanged = new Set<string>();
  #pendingCreated = new Set<string>();
  #pendingDeleted = new Set<string>();
  #rootFilesDirty = false;

  #fileToDependencies = new Map<string, Set<string>>();
  #fileToImporters = new Map<string, Set<string>>();
  #fileToReExporters = new Map<string, Set<string>>();

  #manifestIndex: ManifestIndex;
  #manifest: ManifestRoot;
  #modules: ManifestModule[];
  #transformerManager?: TransformerManager;
  #compilerOptions?: ts.RawCompilerOptions;
  #api?: ts.API;
  #snapshot?: ts.Snapshot;
  #project?: ts.Project;
  #program?: ts.Program<ts.SyntheticProjectId>;
  #watch = false;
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
  }

  #fileExists(location: string): boolean {
    return fs.existsSync(location);
  }

  async #initCompilerOptions(): Promise<ts.RawCompilerOptions> {
    const tsconfigFile = CommonUtil.resolveWorkspace(this.#manifest, 'tsconfig.json');
    if (!this.#fileExists(tsconfigFile)) {
      this.#writeFile(tsconfigFile, JSON.stringify({ extends: '@travetto/compiler/tsconfig.trv.json' }, null, 2));
    }

    const { options } = this.#api!.parseConfigFile(tsconfigFile);

    return {
      ...options,
      noEmit: false,
      allowJs: true,
      sourceRoot: this.#manifest.workspace.path,
      rootDir: this.#manifest.workspace.path,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      outDir: this.#outputPath
    };
  }

  async init(idx: ManifestIndex, watch = false): Promise<this> {
    this.#watch = watch;
    this.#manifestIndex = idx;
    this.#manifest = idx.manifest;
    this.#outputPath = path.resolve(this.#manifest.workspace.path, this.#manifest.build.outputFolder);
    this.#typingsPath = path.resolve(this.#manifest.workspace.path, this.#manifest.build.typesFolder);

    this.#modules = Object.values(this.#manifest.modules);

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
    this.#rootFilesDirty = false;
    return this;
  }

  async initializeTypescript(): Promise<void> {
    if (!this.#api) {
      this.#api = new ts.API({ cwd: this.#manifest.workspace.path });
    }
    this.#compilerOptions ??= await this.#initCompilerOptions();
    this.#transformerManager ??= await TransformerManager.create(this.#manifestIndex);
  }

  dispose(): void {
    if (this.#snapshot && !this.#snapshot.isDisposed()) {
      this.#snapshot.dispose();
    }
    this.#snapshot = undefined;
    this.#project = undefined;
    this.#program = undefined;
    this.#api?.close();
    this.#api = undefined;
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

  async getProgram(force = false): Promise<ts.Program> {
    if (force || !this.#program || !this.#snapshot) {
      await this.initializeTypescript();

      if (!this.#snapshot || !this.#program) {
        const snapshot = this.#api!.createSnapshot({
          createPrograms: [
            {
              rootFiles: this.getAllFiles(),
              compilerOptions: this.#compilerOptions!
            }
          ]
        });
        this.#snapshot = snapshot;
        this.#program = snapshot.operation.createdPrograms[0];
        this.#project = this.#program?.getProject();
      } else {
        const changed = [...this.#pendingChanged];
        const created = [...this.#pendingCreated];
        const deleted = [...this.#pendingDeleted];
        const hasNotifications = changed.length > 0 || created.length > 0 || deleted.length > 0;

        if (hasNotifications || this.#rootFilesDirty) {
          const previousSnapshot = this.#snapshot;
          const previousProgramId = this.#program.id;
          const nextSnapshot = previousSnapshot.update({
            ...(hasNotifications
              ? {
                  fileNotifications: {
                    ...(changed.length ? { changed } : {}),
                    ...(created.length ? { created } : {}),
                    ...(deleted.length ? { deleted } : {})
                  }
                }
              : {}),
            ...(this.#rootFilesDirty
              ? {
                  reconfigurePrograms: [
                    {
                      id: previousProgramId,
                      rootFiles: this.getAllFiles(),
                      compilerOptions: this.#compilerOptions!
                    }
                  ]
                }
              : {})
          });
          previousSnapshot.dispose();
          this.#snapshot = nextSnapshot;
          this.#program = nextSnapshot.getProgram(previousProgramId);
          this.#project = this.#program?.getProject();
        }
      }

      this.#pendingChanged.clear();
      this.#pendingCreated.clear();
      this.#pendingDeleted.clear();
      this.#rootFilesDirty = false;

      if (!this.#program || !this.#project) {
        throw new Error('Failed to create or update TypeScript 7.1 Program');
      }

      this.#transformerManager!.init(this.#project.checker, this.#program);
      await CommonUtil.queueMacroTask();
    }
    return this.#program;
  }

  #resolveEmittedFilePath(entry: CompileStateEntry, emittedPath: string): { outputLocation: string; typingsLocation?: string } {
    return CompilerUtil.resolveEmittedFilePath(entry.outputFile, emittedPath, {
      moduleFile: entry.moduleFile,
      outputPath: this.#outputPath,
      typingsPath: this.#typingsPath
    });
  }

  #writeOutput(outputLocation: string, text: string, typingsLocation?: string, declarationChange?: { changed: boolean }): void {
    text = text.replace(/(support\/|\.\/)jsx-runtime(?:\.ts)?"/g, '$1jsx-runtime.js"');
    if (declarationChange && ManifestModuleUtil.isTypingsFile(outputLocation)) {
      const previous = this.#readFile(outputLocation);
      if (previous !== text) {
        declarationChange.changed = true;
      }
    }
    this.#writeFile(outputLocation, text);
    if (typingsLocation) {
      this.#writeFile(typingsLocation, text);
    }
  }

  #formatSourceMap(rawMapText: string, sourceFile: string, outputLocation: string): string {
    try {
      const parsed = JSON.parse(rawMapText) as {
        version: number;
        file?: string;
        sourceRoot?: string;
        sources?: string[];
        names?: string[];
        mappings: string;
      };
      const rootPrefix = this.#manifest.workspace.path.endsWith('/') ? this.#manifest.workspace.path : `${this.#manifest.workspace.path}/`;
      parsed.file = path.basename(outputLocation);
      parsed.sourceRoot = rootPrefix;
      parsed.sources = [path.toPosix(path.relative(this.#manifest.workspace.path, sourceFile))];
      return JSON.stringify(parsed);
    } catch {
      return rawMapText;
    }
  }

  #resolveWorkspaceDependency(
    specifierText: string,
    specifierNode: ts.StringLiteral,
    sourceFile: string,
    tsSourceFile: ts.SourceFile,
    program: ts.Program
  ): string | undefined {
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
    const resolved = program.getResolvedModuleFromModuleSpecifier(specifierNode, tsSourceFile.fileName);
    return resolved?.resolvedFileName;
  }

  #updateFileDependencies(sourceFile: string, program?: ts.Program): void {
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
            const resolvedFileName = this.#resolveWorkspaceDependency(specifier.text, specifier, sourceFile, tsSourceFile, program);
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

  async compileSourceFile(
    sourceFile: string,
    needsNewProgram = false,
    declarationChange?: { changed: boolean }
  ): Promise<CompilerDiagnosticItem[] | undefined> {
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
        const typingsLocation = CompilerUtil.isExternalTypings(entry.moduleFile)
          ? output.replace(this.#outputPath, this.#typingsPath)
          : undefined;
        this.#writeOutput(output, finalText, typingsLocation);
        break;
      }
      case 'js':
        this.#writeOutput(output, this.readFile(sourceFile)!);
        break;
      case 'typings': {
        const { outputLocation, typingsLocation } = this.#resolveEmittedFilePath(entry, output);
        this.#writeOutput(outputLocation, this.readFile(sourceFile)!, typingsLocation, declarationChange);
        break;
      }
      case 'ts': {
        let program = await this.getProgram(needsNewProgram);
        let tsSourceFile = program.getSourceFile(sourceFile);
        if (!tsSourceFile && this.#sourceFiles.has(sourceFile)) {
          this.#rootFilesDirty = true;
          program = await this.getProgram(true);
          tsSourceFile = program.getSourceFile(sourceFile);
        }
        if (!tsSourceFile) {
          return;
        }
        let semantic: readonly ts.Diagnostic[];
        let syntactic: readonly ts.Diagnostic[];
        let declaration: readonly ts.Diagnostic[];
        try {
          const transformed = this.#transformerManager!.transform(tsSourceFile);

          const [declEmit, semanticDiag, syntacticDiag, declarationDiag] = this.#api!.batch(
            program.getDeclarationEmit.gen([sourceFile]),
            program.getSemanticDiagnostics.gen(sourceFile),
            program.getSyntacticDiagnostics.gen(sourceFile),
            program.getDeclarationDiagnostics.gen(sourceFile)
          );

          semantic = semanticDiag;
          syntactic = syntacticDiag;
          declaration = declarationDiag;

          for (const [emittedPath, emittedFile] of declEmit.outputFiles.entries()) {
            const { outputLocation, typingsLocation } = this.#resolveEmittedFilePath(entry, emittedPath);
            this.#writeOutput(outputLocation, emittedFile.text, typingsLocation, declarationChange);
          }

          if (transformed === tsSourceFile) {
            const jsEmit = program.getJavaScriptEmit([sourceFile]);
            for (const [emittedPath, emittedFile] of jsEmit.outputFiles.entries()) {
              const { outputLocation, typingsLocation } = this.#resolveEmittedFilePath(entry, emittedPath);
              const content = emittedPath.endsWith(ManifestModuleUtil.MAP_EXT)
                ? this.#formatSourceMap(emittedFile.text, sourceFile, outputLocation)
                : emittedFile.text;
              this.#writeOutput(outputLocation, content, typingsLocation, declarationChange);
            }
          } else {
            const { outputLocation, typingsLocation } = this.#resolveEmittedFilePath(entry, output);
            const mapName = `${path.basename(outputLocation)}${ManifestModuleUtil.MAP_EXT}`;
            const rootPrefix = this.#manifest.workspace.path.endsWith('/')
              ? this.#manifest.workspace.path
              : `${this.#manifest.workspace.path}/`;
            const patched = AstPatcher.patchAndTranspile(this.#api!, tsSourceFile, transformed, this.#compilerOptions!, {
              outputFileName: path.basename(outputLocation),
              sourceRoot: rootPrefix,
              relativeSourcePath: path.toPosix(path.relative(this.#manifest.workspace.path, sourceFile))
            });
            let outputText = patched.outputText;
            if (patched.sourceMapText) {
              const mapLocation = `${outputLocation}${ManifestModuleUtil.MAP_EXT}`;
              this.#writeOutput(mapLocation, patched.sourceMapText);
              if (/\/\/# sourceMappingURL=.*$/m.test(outputText)) {
                outputText = outputText.replace(/\/\/# sourceMappingURL=.*$/m, `//# sourceMappingURL=${mapName}`);
              } else {
                outputText = `${outputText}\n//# sourceMappingURL=${mapName}`;
              }
            }
            this.#writeOutput(outputLocation, outputText, typingsLocation, declarationChange);
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : `${error}`;
          this.#failures.set(sourceFile, 1);
          return [{ line: 1, column: 1, message }];
        }

        if (this.#watch) {
          this.#updateFileDependencies(sourceFile, program);
        }

        const diagnostics: CompilerDiagnosticItem[] = [];
        const rawDiagnostics = [...semantic, ...syntactic, ...declaration].filter(
          diagnostic => diagnostic.category === ts.DiagnosticCategory.Error
        );

        for (const diagnostic of rawDiagnostics) {
          const message = ts.flattenDiagnosticMessage(diagnostic, '\n');
          if (
            message.includes("is not under 'rootDir'") ||
            message.includes("does not exist on type 'EnvDataCombinedType'") ||
            message.startsWith('Could not find a declaration file for module') ||
            message.startsWith("Cannot find module '@travetto") ||
            message.startsWith("This JSX tag requires the module path '@travetto") ||
            message.startsWith("JSX element implicitly has type 'any'")
          ) {
            continue;
          }
          const line = diagnostic.startPosition ? diagnostic.startPosition.line + 1 : 1;
          const column = diagnostic.startPosition ? diagnostic.startPosition.character + 1 : 1;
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
      const moduleFile = this.#sourceToEntry.get(file)?.moduleFile ?? file;
      const type = ManifestModuleUtil.getFileType(moduleFile);
      if (type !== 'ts' && type !== 'typings') {
        const diagnostics = (await this.compileSourceFile(file)) ?? [];
        yield { sourceFile: file, diagnostics, duration: Date.now() - start };
      } else {
        const declarationChange = { changed: false };
        const diagnostics = (await this.compileSourceFile(file, type === 'ts' && needsNewProgram, declarationChange)) ?? [];
        if (type === 'ts') {
          needsNewProgram = false;
        }
        yield { sourceFile: file, diagnostics, duration: Date.now() - start };

        if (declarationChange.changed || propagatedDeclarationChanges.has(file)) {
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
    const outputFile = path.resolve(this.#outputPath, ManifestModuleUtil.withOutputExtension(relativeOutput));

    const entry: CompileStateEntry = {
      sourceFile,
      outputFile,
      module,
      import: `${module.name}/${moduleFile}`,
      moduleFile
    };

    this.#outputToEntry.set(outputFile, entry);
    if (!this.#sourceFiles.has(sourceFile)) {
      this.#sourceFiles.add(sourceFile);
      this.#pendingCreated.add(sourceFile);
      this.#pendingDeleted.delete(sourceFile);
      this.#rootFilesDirty = true;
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
      this.#pendingChanged.add(sourceFile);
    }
    return changed;
  }

  resetSource(sourceFile: string): void {
    this.#sourceContents.delete(sourceFile);
    this.#pendingChanged.add(sourceFile);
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

    this.#sourceContents.delete(sourceFile);
    this.#sourceToEntry.delete(sourceFile);
    if (this.#sourceFiles.delete(sourceFile)) {
      this.#pendingDeleted.add(sourceFile);
      this.#pendingCreated.delete(sourceFile);
      this.#pendingChanged.delete(sourceFile);
      this.#rootFilesDirty = true;
    }
    if (entry?.outputFile) {
      this.#outputToEntry.delete(entry.outputFile);
    }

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
  }

  /**
   * Rebuild and write workspace and dependent manifests after initial compilation
   */
  async rebuildManifests(reload = false): Promise<void> {
    const manifest = await ManifestUtil.buildManifest(this.#manifestIndex.manifest);
    await ManifestUtil.writeManifest(manifest);
    await ManifestUtil.writeDependentManifests(manifest);
    if (reload) {
      this.#manifestIndex.reinit();
      this.#manifest = this.#manifestIndex.manifest;
    }
  }

  writeFile(outputFile: string, text: string): void {
    text = text.replace(/(support\/|\.\/)jsx-runtime(?:\.ts)?"/g, '$1jsx-runtime.js"');
    this.#writeFile(outputFile, text);
  }

  readFile(sourceFile: string): string | undefined {
    const contents = this.#sourceContents.get(sourceFile) ?? this.#readFile(sourceFile);
    this.#sourceContents.set(sourceFile, contents);
    return contents;
  }
}
