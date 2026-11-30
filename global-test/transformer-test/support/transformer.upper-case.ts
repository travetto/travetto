import { CoreUtil, TransformerHandler, type TransformerState, type ts } from '@travetto/transformer';

export class MakeUpper {
  static {
    TransformerHandler(this, this.handleMethod, 'after', 'method');
  }

  static handleMethod(state: TransformerState, node: ts.MethodDeclaration): typeof node {
    if (!/@travetto-test[/]transformer[/]src[/]tree\d*.ts/.test(state.importName)) {
      // Only apply to my source code
      return node;
    }
    return state.factory.updateMethodDeclaration(
      node,
      node.modifiers,
      node.asteriskToken,
      node.name,
      node.postfixToken,
      node.typeParameters,
      node.parameters,
      node.type,
      state.factory.createBlock([
        state.factory.createReturnStatement(state.fromLiteral(CoreUtil.getNodeText(node.name, state.source).toUpperCase()))
      ])
    );
  }
}
