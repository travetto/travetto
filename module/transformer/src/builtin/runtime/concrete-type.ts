import * as ts from 'typescript/ast';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';
import type { Import } from '../../types/shared.ts';
import { DocUtil } from '../../util/doc.ts';

const SRC = '@travetto/runtime/src/types.ts';
const FUNCTION_SRC = '@travetto/runtime/src/function.ts';
const DefineConcreteImportSymbol = Symbol();

interface ConcreteState {
  [DefineConcreteImportSymbol]?: Import;
}

/**
 * Providing support for concrete types
 */
export class ConcreteTransformer {
  static {
    TransformerHandler(this, this.onInterface, 'before', 'interface');
    TransformerHandler(this, this.onTypeAlias, 'before', 'type');
    TransformerHandler(this, this.onToConcreteCall, 'before', 'call');
  }

  static #isConcreteSimple(node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration): boolean {
    return DocUtil.hasDocTag(node, 'concrete') && DocUtil.readDocTag(node, 'concrete').length === 0;
  }

  static #createConcreteFunction(state: TransformerState & ConcreteState, name: string | ts.Identifier): void {
    const final = typeof name === 'string' ? name : state.getText(name);
    state[DefineConcreteImportSymbol] ??= state.importFile(FUNCTION_SRC);

    const declaration = state.factory.createFunctionDeclaration(
      [state.factory.createToken(ts.SyntaxKind.ExportKeyword)],
      undefined,
      state.factory.createIdentifier(`${final}$Concrete`),
      [],
      [],
      undefined,
      state.factory.createBlock([])
    );

    state.addStatements([
      declaration,
      state.factory.createExpressionStatement(
        state.factory.createCallExpression(
          state.createAccess(state[DefineConcreteImportSymbol].identifier, 'defineConcrete'),
          undefined,
          undefined,
          [declaration.name!, state.fromLiteral(final), state.getModuleIdentifier()],
          ts.NodeFlags.None
        )
      )
    ]);
  }

  /**
   * Handle concrete interface
   */
  static onInterface(state: TransformerState & ConcreteState, node: ts.InterfaceDeclaration): typeof node {
    if (this.#isConcreteSimple(node)) {
      this.#createConcreteFunction(state, node.name);
    }
    return node;
  }

  /**
   * Handle type alias
   */
  static onTypeAlias(state: TransformerState & ConcreteState, node: ts.TypeAliasDeclaration): typeof node {
    if (this.#isConcreteSimple(node)) {
      this.#createConcreteFunction(state, node.name);
    }
    return node;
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
