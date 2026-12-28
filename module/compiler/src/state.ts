import fs from 'node:fs';

import type * as ts from 'typescript/ast';
import type * as tss from 'typescript/sync';

import { DEFAULT_OUTPUT_FOLDER, ManifestModuleUtil, path } from '@travetto/manifest';

import { CommonUtil } from './common.ts';
import { CompilerEmitUtil } from './emit.ts';
import { CompilerProgram } from './program.ts';
import type { CompilerDiagnosticItem, CompilerSourceEntry, CompileStateEntry } from './types.ts';
import { CompilerUtil } from './util.ts';

const COMPILER_FILE_PATTERN = /(?:^|\/)(?:compiler|manifest|transformer)\/(?:index\.ts|(?:src|support|bin)\/)/;

export class CompilerState {
  static async get(
    workspacePath: string,
    entries: readonly CompilerSourceEntry[],
    watch = false,
    noEmit = false,
    outputFolder = DEFAULT_OUTPUT_FOLDER
  ): Promise<CompilerState> {
    return new CompilerState().init(workspacePath, entries, watch, noEmit, outputFolder);
  }

  #failures = new Map<string, number>();
  #sourceFiles = new Set<string>();
  #sourceToEntry = new Map<string, CompileStateEntry>();
  #roots: { rootDir: string; outDir: string }[] = [];

  #sourceContents = new Map<string, string | undefined>();

  #fileToDependencies = new Map<string, Set<string>>();
  #fileToImporters = new Map<string, Set<string>>();
  #fileToReExporters = new Map<string, Set<string>>();

  #workspacePath = '';
  #tsProgram!: CompilerProgram;
  #watch = false;
  #noEmit = false;
  #dependenciesPromise?: Promise<void>;

  #readFile(sourceFile: string): string | undefined {
    const location = this.#sourceToEntry.get(sourceFile)?.sourceFilePath ?? sourceFile;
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

  async init(
    workspacePath: string,
    entries: readonly CompilerSourceEntry[],
    watch = false,
    noEmit = false,
    outputFolder = DEFAULT_OUTPUT_FOLDER
  ): Promise<this> {
    this.#workspacePath = path.toPosix(workspacePath);
    this.#watch = watch;
    this.#noEmit = noEmit;
    this.#tsProgram = new CompilerProgram(this.#workspacePath, { noEmit, outputFolder });

    const seenRoots = new Set<string>();
    for (const entry of entries) {
      if (!seenRoots.has(entry.rootDir)) {
        seenRoots.add(entry.rootDir);
        this.#roots.push({ rootDir: entry.rootDir, outDir: entry.outDir });
      }
      if (ManifestModuleUtil.isSourceType(entry.sourceFilePath)) {
        this.registerInput(entry);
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

  get workspacePath(): string {
    return this.#workspacePath;
  }

  async getProgram(force = false): Promise<tss.Program> {
    return this.#tsProgram.getProgram(() => this.getAllFiles(), force);
  }

  #getDeclarationFile(sourceFile: string, entry: CompileStateEntry, type: 'ts' | 'typings'): string {
    if (type === 'typings') {
      return entry.outputFilePath;
    }
    const extension = sourceFile.endsWith('.mts') ? '.d.mts' : sourceFile.endsWith('.cts') ? '.d.cts' : ManifestModuleUtil.TYPINGS_EXT;
    return `${ManifestModuleUtil.withoutOutputExtension(entry.outputFilePath)}${extension}`;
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
    if (!program || !this.#sourceToEntry.has(sourceFile)) {
      return;
    }

    const nextDependencies = new Set<string>();
    const tsSourceFile = program.getSourceFile(sourceFile);
    if (tsSourceFile) {
      for (const { specifier, isExport } of CompilerEmitUtil.extractModuleSpecifiers(tsSourceFile)) {
        const resolvedFileName = this.#resolveWorkspaceDependency(specifier.text, specifier, sourceFile, tsSourceFile, program);
        if (resolvedFileName && this.#sourceToEntry.has(resolvedFileName) && resolvedFileName !== sourceFile) {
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
      if (entry && ManifestModuleUtil.getFileType(entry.moduleFile) === 'ts') {
        this.#updateFileDependencies(sourceFile, program);
      }
    }
  }

  async compileSourceFile(sourceFile: string, needsNewProgram = false): Promise<CompilerDiagnosticItem[] | undefined> {
    const entry = this.#sourceToEntry.get(sourceFile);
    const output = entry?.outputFilePath;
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
        const { outputLocation } = CompilerUtil.resolveEmittedFilePath(entry.outputFilePath, output);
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
                workspacePath: this.#workspacePath,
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

  async #compileBatch(
    entries: CompileStateEntry[],
    needsNewProgram: boolean
  ): Promise<{ results: { sourceFilePath: string; diagnostics: CompilerDiagnosticItem[]; duration: number }[]; emittedNewDeclaration: boolean }> {
    const start = Date.now();
    const hadDeclarations = new Map<string, boolean>();
    for (const entry of entries) {
      this.#failures.delete(entry.sourceFilePath);
      const declarationFile = this.#getDeclarationFile(entry.sourceFilePath, entry, 'ts');
      hadDeclarations.set(entry.sourceFilePath, this.#fileExists(declarationFile));
    }

    const batchResult = await this.#tsProgram.withProgram(
      () => this.getAllFiles(),
      needsNewProgram,
      async program => {
        const items: { sourceFile: ts.SourceFile; transformed: ts.SourceFile; outputFile: string }[] = [];
        for (const entry of entries) {
          const tsSourceFile = program.getSourceFile(entry.sourceFilePath);
          if (!tsSourceFile) {
            continue;
          }
          const transformed = this.#noEmit ? tsSourceFile : this.#tsProgram.transformerManager.transform(tsSourceFile);
          items.push({ sourceFile: tsSourceFile, transformed, outputFile: entry.outputFilePath });
        }
        return CompilerEmitUtil.emitSourceFiles({
          api: this.#tsProgram.api,
          program,
          compilerOptions: this.#tsProgram.compilerOptions,
          workspacePath: this.#workspacePath,
          items,
          checkOnly: this.#noEmit
        });
      }
    );

    let emittedNewDeclaration = false;
    const perFileDuration = entries.length ? Math.round((Date.now() - start) / entries.length) : 0;
    const results: { sourceFilePath: string; diagnostics: CompilerDiagnosticItem[]; duration: number }[] = [];

    for (const entry of entries) {
      const result = batchResult.get(entry.sourceFilePath);
      if (!result) {
        results.push({ sourceFilePath: entry.sourceFilePath, diagnostics: [], duration: perFileDuration });
        continue;
      }
      const skipEmit = this.#noEmit || (result.diagnostics.length > 0 && this.#tsProgram.getNoEmitOnError());
      if (!skipEmit) {
        for (const output of result.outputs) {
          this.writeFile(output.outputLocation, output.text);
        }
        if (!hadDeclarations.get(entry.sourceFilePath)) {
          const declarationFile = this.#getDeclarationFile(entry.sourceFilePath, entry, 'ts');
          if (this.#fileExists(declarationFile)) {
            emittedNewDeclaration = true;
          }
        }
      }
      if (result.diagnostics.length) {
        this.#failures.set(entry.sourceFilePath, result.diagnostics.length);
      }
      results.push({ sourceFilePath: entry.sourceFilePath, diagnostics: result.diagnostics, duration: perFileDuration });
    }

    return { results, emittedNewDeclaration };
  }

  async *compileAffectedFiles(
    changedFiles: string[]
  ): AsyncGenerator<{ sourceFilePath: string; diagnostics: CompilerDiagnosticItem[]; duration: number }> {
    const initialSet = new Set<string>(changedFiles);
    for (const failedFile of this.#failures.keys()) {
      initialSet.add(failedFile);
    }

    const sortedFiles = [...initialSet].toSorted(
      (left, right) => (this.#sourceToEntry.get(left)?.order ?? 0) - (this.#sourceToEntry.get(right)?.order ?? 0)
    );

    if (!this.#watch) {
      const tiers = new Map<number, CompileStateEntry[]>();
      const nonTsFiles: string[] = [];
      for (const file of sortedFiles) {
        const entry = this.#sourceToEntry.get(file);
        const type = ManifestModuleUtil.getFileType(entry?.moduleFile ?? file);
        if (entry && type === 'ts') {
          tiers.getOrInsert(entry.order, []).push(entry);
        } else {
          nonTsFiles.push(file);
        }
      }

      for (const file of nonTsFiles) {
        const start = Date.now();
        const diagnostics = (await this.compileSourceFile(file)) ?? [];
        yield { sourceFilePath: file, diagnostics, duration: Date.now() - start };
      }

      let needsNewProgram = true;
      for (const tierEntries of tiers.values()) {
        try {
          const { results, emittedNewDeclaration } = await this.#compileBatch(tierEntries, needsNewProgram);
          needsNewProgram = emittedNewDeclaration;
          for (const result of results) {
            yield result;
          }
        } catch {
          // Fall back to per-file emit if a batch throws (e.g., I/O blocker on one file)
          for (const entry of tierEntries) {
            const start = Date.now();
            const diagnostics = (await this.compileSourceFile(entry.sourceFilePath, needsNewProgram)) ?? [];
            needsNewProgram = false;
            yield { sourceFilePath: entry.sourceFilePath, diagnostics, duration: Date.now() - start };
          }
        }
      }
      return;
    }

    const queue = new Set<string>(sortedFiles);

    const processed = new Set<string>();
    const propagatedDeclarationChanges = new Set<string>();
    let needsNewProgram = true;
    let currentOrder = -1;
    let orderEmittedNewDeclaration = false;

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
        yield { sourceFilePath: file, diagnostics, duration: Date.now() - start };
      } else {
        const nextOrder = entry?.order ?? currentOrder;
        if (nextOrder > currentOrder) {
          if (orderEmittedNewDeclaration) {
            needsNewProgram = true;
            orderEmittedNewDeclaration = false;
          }
          currentOrder = nextOrder;
        }
        const declarationFile = entry ? this.#getDeclarationFile(file, entry, type) : undefined;
        const hadDeclaration = declarationFile ? this.#fileExists(declarationFile) : true;
        const previousDeclaration = this.#watch && declarationFile ? this.#readFile(declarationFile) : undefined;
        const diagnostics = (await this.compileSourceFile(file, type === 'ts' && needsNewProgram)) ?? [];
        if (type === 'ts') {
          needsNewProgram = false;
          if (!this.#noEmit && !hadDeclaration && declarationFile && this.#fileExists(declarationFile)) {
            orderEmittedNewDeclaration = true;
          }
        }
        yield { sourceFilePath: file, diagnostics, duration: Date.now() - start };

        const declarationChanged = this.#watch && !!declarationFile && this.#readFile(declarationFile) !== previousDeclaration;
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
   * Type-check all program files in bulk without emitting outputs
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

  hasErrors(sourceFile?: string): boolean {
    return sourceFile ? this.#failures.has(sourceFile) : this.#failures.size > 0;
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
    return COMPILER_FILE_PATTERN.test(path.toPosix(file));
  }

  registerInput(sourceEntry: CompilerSourceEntry): CompileStateEntry {
    const sourceFile = path.toPosix(sourceEntry.sourceFilePath);
    const entry: CompileStateEntry = {
      sourceFilePath: sourceFile,
      outputFilePath: path.toPosix(sourceEntry.outputFilePath),
      rootDir: path.toPosix(sourceEntry.rootDir),
      outDir: path.toPosix(sourceEntry.outDir),
      moduleFile: path.relative(sourceEntry.rootDir, sourceFile),
      order: sourceEntry.order ?? 0
    };

    if (!this.#sourceFiles.has(sourceFile)) {
      this.#sourceFiles.add(sourceFile);
      this.#tsProgram.markCreated(sourceFile);
    }
    this.#sourceToEntry.set(sourceFile, entry);

    return entry;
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

    const targetOutput = entry?.outputFilePath ?? outputFile;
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

  #findRootForFile(file: string): { rootDir: string; outDir: string } | undefined {
    const normalized = path.toPosix(file);
    let best: { rootDir: string; outDir: string } | undefined;
    let bestLength = -1;
    for (const root of this.#roots) {
      const prefix = root.rootDir.endsWith('/') ? root.rootDir : `${root.rootDir}/`;
      if (normalized.startsWith(prefix) && root.rootDir.length > bestLength) {
        best = root;
        bestLength = root.rootDir.length;
      }
    }
    return best;
  }

  /**
   * Resolve or register an arbitrary workspace source file if it sits under a known tsconfig rootDir
   */
  registerArbitraryFile(file: string): CompileStateEntry | undefined {
    const existing = this.getBySource(file);
    if (existing) {
      return existing;
    }
    const root = this.#findRootForFile(file);
    if (root && this.#fileExists(file) && ManifestModuleUtil.isSourceType(file)) {
      return this.registerInput({
        sourceFilePath: file,
        outputFilePath: CompilerUtil.resolveOutputFile(file, root.rootDir, root.outDir),
        rootDir: root.rootDir,
        outDir: root.outDir
      });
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
