import type * as ts from 'typescript/ast';
import type * as AstFactory from 'typescript/ast/factory';

import type { IndexedFile } from '@travetto/manifest';

/**
 * Decorator metadata
 */
export type DecoratorMeta = {
  decorator: ts.Decorator;
  identifier: ts.Identifier;
  module?: string;
  file?: string;
  targets?: string[];
  name?: string;
  options?: string[];
};

export type State = {
  source: ts.SourceFile;
  factory: typeof AstFactory;
  importName: string;
  entry?: IndexedFile;
  added: Map<number, ts.Statement[]>;
  getDecoratorList(node: ts.Node): DecoratorMeta[];
  finalize(source: ts.SourceFile): ts.SourceFile;
};

export type TransformPhase = 'before' | 'after';

export type TransformerType = 'class' | 'method' | 'property' | 'getter' | 'setter' | 'static-method' | 'call' | 'import';

export type Transformer = {
  name: string;
};

export type TransformerSet<S extends State = State> = Map<'before' | 'after', Map<string, NodeTransformer<S>[]>>;

export interface NodeTransformer<S extends State = State, T extends TransformerType = TransformerType, N extends ts.Node = ts.Node> {
  type: T;
  key: string;
  target?: string[];
  before?<Z extends ts.Node = ts.Node>(state: S, node: N, dm?: DecoratorMeta): Z | undefined;
  after?<Z extends ts.Node = ts.Node>(state: S, node: N, dm?: DecoratorMeta): Z | undefined;
}
