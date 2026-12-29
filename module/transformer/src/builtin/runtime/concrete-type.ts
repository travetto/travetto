import * as ts from 'typescript/ast';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';

const SRC = '@travetto/runtime/src/types.ts';

/**
 * Rewrites `toConcrete<T>()` calls to pass the resolved concrete type token.
 */
export class ConcreteTransformer {
  static {
    TransformerHandler(this, this.onToConcreteCall, 'before', 'call');
  }

  static onToConcreteCall(state: TransformerState, node: ts.CallExpression): typeof node {
    if (
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'toConcrete' &&
      node.typeArguments?.length &&
      node.arguments.length === 0
    ) {
      const type = state.resolveType(node.expression);
      if ('importName' in type && type.importName === SRC) {
        const [target] = node.typeArguments;
        return state.factory.updateCallExpression(node, node.expression, node.questionDotToken, node.typeArguments, [
          state.getConcreteType(target)
        ]);
      }
    }

    return node;
  }
}
