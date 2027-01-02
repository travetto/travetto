import * as ts from 'typescript/ast';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';

const CONSOLE_IMPORT = '@travetto/runtime/src/console.ts';
const EXCLUDED_MODULES = new Set(['@travetto/compiler', '@travetto/manifest', '@travetto/transformer', '@travetto/watch']);

type CustomState = TransformerState & {
  imported?: ts.Identifier;
};

const LOG_LEVEL_MAP: Record<string, string> = {
  log: 'info',
  info: 'info',
  debug: 'debug',
  warn: 'warn',
  error: 'error'
};

/**
 * Logging support with code-location aware messages.
 */
export class ConsoleLogTransformer {
  static {
    TransformerHandler(this, this.onLogCall, 'before', 'call');
  }

  static onLogCall(state: CustomState, node: ts.CallExpression): typeof node | ts.Identifier {
    if (EXCLUDED_MODULES.has(state.entry.module)) {
      return node;
    }

    if (!ts.isPropertyAccessExpression(node.expression)) {
      return node;
    }

    const { expression: expr, name } = node.expression;
    if (!ts.isIdentifier(expr) || expr.text !== 'console' || !ts.isIdentifier(name)) {
      return node;
    }

    const level = LOG_LEVEL_MAP[name.text];
    if (!level) {
      return node;
    }

    const identifier = (state.imported ??= state.importFile(CONSOLE_IMPORT).identifier);
    return state.factory.updateCallExpression(node, state.createAccess(identifier, 'log'), node.questionDotToken, node.typeArguments, [
      state.fromLiteral({
        level: state.factory.createStringLiteral(level, ts.TokenFlags.None),
        import: state.getModuleIdentifier(),
        line: state.getLine(node),
        args: node.arguments.slice(0)
      })
    ]);
  }
}
