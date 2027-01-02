import fs from 'node:fs';
import timers from 'node:timers/promises';

import type * as ts from 'typescript/ast';
import type * as tss from 'typescript/sync';

import { ManifestExtensionUtil, ManifestModuleUtil, path } from '@travetto/manifest';
import { TOOLCHAIN_MODULES } from '@travetto/transformer';

import { CompilerEmitUtil, type EmitOutputEntry } from './emit.ts';
import { CompilerProgram } from './program.ts';
import type { CompilerDiagnosticItem, CompilerSourceEntry, CompileStateEntry } from './types.ts';
import { CompilerUtil } from './util.ts';

export class CompilerState {
  static async get(workspacePath: string, entries: readonly CompilerSourceEntry[], watch = false, noEmit = false): Promise<CompilerState> {
    return new CompilerState().init(workspacePath, entries, watch, noEmit);
  }

  #failures = new Map<string, number>();
  #deferredSources = new Set<string>();
  #sourceFiles = new Set<string>();
  #sourceToEntry = new Map<string, CompileStateEntry>();
  #roots: { rootDir: string; outDir: string }[] = [];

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

  async init(workspacePath: string, entries: readonly CompilerSourceEntry[], watch = false, noEmit = false): Promise<this> {
    this.#workspacePath = path.toPosix(workspacePath);
    this.#watch = watch;
    this.#noEmit = noEmit;
    this.#tsProgram = new CompilerProgram(this.#workspacePath, { noEmit });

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

  dispose(): void {
    this.#tsProgram.dispose();
  }

  get workspacePath(): string {
    return this.#workspacePath;
  }

  async getProgram(force = false): Promise<tss.Program> {
    return this.#tsProgram.getProgram(() => this.getAllFiles(), force);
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
      await timers.setImmediate(undefined);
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

  async compileSourceFile(
    sourceFile: string,
    needsNewProgram = false,
    stagedOutputs?: EmitOutputEntry[]
  ): Promise<CompilerDiagnosticItem[] | undefined> {
    const entry = this.#sourceToEntry.get(sourceFile);
    const output = entry?.outputFilePath;
    if (!output || !entry) {
      return;
    }

    const emitOutput = (outputLocation: string, text: string): void => {
      if (stagedOutputs) {
        stagedOutputs.push({ outputLocation, text });
      } else {
        this.writeFile(outputLocation, text);
      }
    };

    this.#failures.delete(sourceFile);

    switch (ManifestModuleUtil.getFileType(entry.moduleFile)) {
      case 'js':
        if (!this.#noEmit && output !== sourceFile) {
          emitOutput(output, this.#readFile(sourceFile)!);
        }
        break;
      case 'typings': {
        const outputLocation = ManifestExtensionUtil.resolveEmittedFilePath(entry.outputFilePath, output);
        if (!this.#noEmit && outputLocation !== sourceFile) {
          emitOutput(outputLocation, this.#readFile(sourceFile)!);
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
              emitOutput(item.outputLocation, item.text);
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
  ): AsyncGenerator<{ sourceFilePath: string; diagnostics: CompilerDiagnosticItem[]; duration: number }> {
    const initialSet = new Set<string>(changedFiles);
    for (const failedFile of this.#failures.keys()) {
      initialSet.add(failedFile);
    }
    for (const deferredFile of this.#deferredSources) {
      if (this.#sourceFiles.has(deferredFile)) {
        initialSet.add(deferredFile);
      }
    }

    if (!initialSet.size) {
      return;
    }

    await this.#tsProgram.initialize();
    const deferWrites = !this.#noEmit && this.#tsProgram.getNoEmitOnError();
    const stagedOutputs: EmitOutputEntry[] | undefined = deferWrites ? [] : undefined;

    const queue = new Set<string>(
      [...initialSet].toSorted((left, right) => (this.#sourceToEntry.get(left)?.order ?? 0) - (this.#sourceToEntry.get(right)?.order ?? 0))
    );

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
        const diagnostics = (await this.compileSourceFile(file, false, stagedOutputs)) ?? [];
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
        const declarationFile = entry ? ManifestExtensionUtil.withExtension(entry.outputFilePath, 'types') : undefined;
        const hadDeclaration = declarationFile ? this.#fileExists(declarationFile) : true;
        const previousDeclaration = this.#watch && declarationFile ? this.#readFile(declarationFile) : undefined;
        const stagedStart = stagedOutputs?.length ?? 0;
        const diagnostics = (await this.compileSourceFile(file, type === 'ts' && needsNewProgram, stagedOutputs)) ?? [];
        if (type === 'ts') {
          needsNewProgram = false;
          if (!this.#noEmit && !hadDeclaration && declarationFile && !deferWrites && this.#fileExists(declarationFile)) {
            orderEmittedNewDeclaration = true;
          }
        }
        yield { sourceFilePath: file, diagnostics, duration: Date.now() - start };

        let nextDeclaration: string | undefined;
        if (this.#watch && declarationFile) {
          if (stagedOutputs) {
            nextDeclaration = stagedOutputs.slice(stagedStart).find(item => item.outputLocation === declarationFile)?.text;
          } else {
            nextDeclaration = this.#readFile(declarationFile);
          }
        }
        const declarationChanged = this.#watch && !!declarationFile && nextDeclaration !== previousDeclaration;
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

    if (stagedOutputs) {
      if (this.hasErrors()) {
        for (const file of processed) {
          this.#deferredSources.add(file);
        }
      } else {
        for (const item of stagedOutputs) {
          this.writeFile(item.outputLocation, item.text);
        }
        this.#deferredSources.clear();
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
    const relative = path.relative(this.#workspacePath, path.toPosix(file));
    const [prefix, moduleName, ...rest] = relative.split('/');
    const folder =
      prefix === 'module' && TOOLCHAIN_MODULES.has(`@travetto/${moduleName}`)
        ? ManifestModuleUtil.getFolderKeyOptional(rest.join('/'))
        : undefined;
    return folder === '$index' || folder === 'src' || folder === 'support' || folder === 'bin';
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
    this.#deferredSources.delete(sourceFile);
    const entry = this.#sourceToEntry.get(sourceFile);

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
}
