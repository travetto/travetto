import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import type * as ts from 'typescript/ast';
import type * as tss from 'typescript/sync';

import type { ManifestIndex } from '@travetto/manifest';

import { getAllTransformers } from './register.ts';
import { SimpleResolver } from './resolver/service.ts';
import { TransformerState } from './state.ts';
import type { NodeTransformer } from './types/visitor.ts';
import { VisitorFactory } from './visitor.ts';

/**
 * Manages the typescript transformers
 */
export class TransformerManager {
  /**
   * Create transformer manager
   * @param transformerFiles
   * @param manifest
   * @returns
   */
  static async create(manifestIndex: ManifestIndex): Promise<TransformerManager> {
    const transformerFiles = manifestIndex.find({ folder: folder => folder === '$transformer' }).map(file => file.sourceFile);

    const transformers: NodeTransformer<TransformerState>[] = [];

    for (const file of transformerFiles) {
      // Exclude based on blacklist
      const entry = manifestIndex.getEntry(file)!;
      const module = manifestIndex.getModule(entry.module)!;
      const targetFile = !module.workspace || existsSync(entry.outputFile) ? entry.outputFile : entry.sourceFile;
      transformers.push(...getAllTransformers(await import(pathToFileURL(targetFile).href), entry.module));
    }

    for (const transformer of transformers) {
      process.send?.({
        type: 'log',
        payload: {
          level: 'debug',
          message: `Loaded Transformer: ${transformer.key}#${transformer.type}`,
          scope: 'transformers'
        }
      });
    }

    // Prepare a new visitor factory with a given type checker
    return new TransformerManager(manifestIndex, transformers);
  }

  #visitor?: VisitorFactory<TransformerState>;
  #transformers: NodeTransformer<TransformerState>[];
  #manifestIndex: ManifestIndex;

  constructor(manifestIndex: ManifestIndex, transformers: NodeTransformer<TransformerState>[]) {
    this.#transformers = transformers;
    this.#manifestIndex = manifestIndex;
  }

  /**
   * Initialize with type checker and program for the active snapshot
   */
  init(checker: tss.Checker, program: tss.Program): void {
    const resolver = new SimpleResolver(checker, this.#manifestIndex, program);
    this.#visitor = new VisitorFactory(source => new TransformerState(source, resolver), this.#transformers);
  }

  /**
   * Transform a source file AST
   */
  transform(sourceFile: ts.SourceFile): ts.SourceFile {
    if (!this.#visitor) {
      throw new Error('TransformerManager has not been initialized');
    }
    return this.#visitor.transform(sourceFile);
  }
}
