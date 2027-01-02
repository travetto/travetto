import type * as ts from 'typescript/ast';
import type * as tss from 'typescript/sync';

import { ConcreteTransformer } from './builtin/runtime/concrete-type.ts';
import { ConsoleLogTransformer } from './builtin/runtime/console-log.ts';
import { SchemaTransformer } from './builtin/schema/schema.ts';
import { AssertImportTransformer } from './builtin/test/assert-import.ts';
import { getTransformerHandlers } from './register.ts';
import { SimpleResolver } from './resolver/service.ts';
import { TransformerState } from './state.ts';
import type { NodeTransformer } from './types/visitor.ts';
import { VisitorFactory } from './visitor.ts';

export const TOOLCHAIN_MODULES = new Set(['@travetto/compiler', '@travetto/manifest', '@travetto/transformer', '@travetto/watch']);

const BUILTIN_TRANSFORMERS = [
  { module: '@travetto/runtime', transformer: ConcreteTransformer },
  { module: '@travetto/runtime', transformer: ConsoleLogTransformer },
  { module: '@travetto/schema', transformer: SchemaTransformer },
  { module: '@travetto/test', transformer: AssertImportTransformer }
];

/**
 * Manages the typescript transformers
 */
export class TransformerManager {
  /**
   * Create transformer manager with all built-in transformers
   */
  static create(): TransformerManager {
    const transformers = BUILTIN_TRANSFORMERS.flatMap(({ module, transformer }) => getTransformerHandlers(transformer, module));
    return new TransformerManager(transformers);
  }

  #resolver?: SimpleResolver;
  #visitor?: VisitorFactory<TransformerState>;
  #transformers: NodeTransformer<TransformerState>[];

  constructor(transformers: NodeTransformer<TransformerState>[]) {
    this.#transformers = transformers;
  }

  /**
   * Initialize with type checker and program for the active snapshot
   */
  init(checker: tss.Checker, program: tss.Program): void {
    this.#resolver = new SimpleResolver(checker, program);
    this.#visitor = new VisitorFactory(source => new TransformerState(source, this.#resolver!), this.#transformers);
  }

  /**
   * Transform a source file AST
   */
  transform(sourceFile: ts.SourceFile): ts.SourceFile {
    if (!this.#visitor || !this.#resolver) {
      throw new Error('TransformerManager has not been initialized');
    }
    const entry = this.#resolver.getFileImport(sourceFile.fileName);
    if (entry && TOOLCHAIN_MODULES.has(entry.module) && entry.role !== 'test' && entry.role !== 'doc') {
      return sourceFile;
    }
    return this.#visitor.transform(sourceFile);
  }
}
