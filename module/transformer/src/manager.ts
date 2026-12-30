import type * as ts from 'typescript/ast';
import type * as tss from 'typescript/sync';

import { PackageUtil } from '@travetto/manifest';

import { ConcreteTransformer } from './builtin/runtime/concrete-type.ts';
import { ConsoleLogTransformer } from './builtin/runtime/console-log.ts';
import { SchemaTransformer } from './builtin/schema/schema.ts';
import { AssertImportTransformer } from './builtin/test/assert-import.ts';
import { getTransformerHandlers } from './register.ts';
import { SimpleResolver } from './resolver/service.ts';
import { TransformerState } from './state.ts';
import type { NodeTransformer } from './types/visitor.ts';
import { VisitorFactory } from './visitor.ts';

const BUILTIN_TRANSFORMERS = [
  { module: '@travetto/runtime', transformer: ConcreteTransformer },
  { module: '@travetto/runtime', transformer: ConsoleLogTransformer },
  { module: '@travetto/schema', transformer: SchemaTransformer },
  { module: '@travetto/test', transformer: AssertImportTransformer }
];

function isModuleInstalled(moduleName: string, root?: string): boolean {
  try {
    PackageUtil.resolvePackagePath(moduleName, root);
    return true;
  } catch {
    return false;
  }
}

/**
 * Manages the typescript transformers
 */
export class TransformerManager {
  /**
   * Create transformer manager
   */
  static create(workspacePath?: string): TransformerManager {
    const installed = new Map<string, boolean>();
    const transformers = BUILTIN_TRANSFORMERS.filter(({ module }) =>
      installed.getOrInsertComputed(module, () => isModuleInstalled(module, workspacePath))
    ).flatMap(({ module, transformer }) => getTransformerHandlers(transformer, module));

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
    this.#visitor = new VisitorFactory(source => {
      const entry = resolver.getFileImport(source.fileName);
      return entry ? new TransformerState(source, resolver, entry) : undefined;
    }, this.#transformers);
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
