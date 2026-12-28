import type * as ts from 'typescript/ast';
import type * as tss from 'typescript/sync';

import { ConcreteTransformer } from './builtin/runtime/concrete-type.ts';
import { ConsoleLogTransformer } from './builtin/runtime/console-log.ts';
import { RegisterTransformer } from './builtin/runtime/function-metadata.ts';
import { SchemaTransformer } from './builtin/schema/schema.ts';
import { getTransformerHandlers } from './register.ts';
import { SimpleResolver } from './resolver/service.ts';
import { TransformerState } from './state.ts';
import type { NodeTransformer } from './types/visitor.ts';
import { VisitorFactory } from './visitor.ts';

const BUILTIN_TRANSFORMERS = [
  { module: '@travetto/runtime', transformer: ConcreteTransformer },
  { module: '@travetto/runtime', transformer: ConsoleLogTransformer },
  { module: '@travetto/runtime', transformer: RegisterTransformer },
  { module: '@travetto/schema', transformer: SchemaTransformer }
];

/**
 * Manages the typescript transformers
 */
export class TransformerManager {
  /**
   * Create transformer manager
   */
  static async create(): Promise<TransformerManager> {
    const transformers = BUILTIN_TRANSFORMERS.flatMap(({ module, transformer }) => getTransformerHandlers(transformer, module));

    for (const transformer of transformers) {
      process.send?.({
        type: 'log',
        payload: {
          level: 'debug',
          message: `Loaded Transformer: ${transformer.key}#${transformer.type}`
        }
      });
    }

    // Prepare a new visitor factory with a given type checker
    return new TransformerManager(transformers);
  }

  #visitor?: VisitorFactory<TransformerState>;
  #transformers: NodeTransformer<TransformerState>[];

  constructor(transformers: NodeTransformer<TransformerState>[]) {
    this.#transformers = transformers;
  }

  /**
   * Initialize with type checker and program for the active snapshot
   */
  init(checker: tss.Checker, program: tss.Program): void {
    const resolver = new SimpleResolver(checker, program);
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
