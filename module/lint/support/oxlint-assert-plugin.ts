const ASSERT_SOURCES = new Set(['node:assert', 'node:assert/strict', 'assert', 'assert/strict']);

const OPERATOR_TO_METHOD: Record<string, string> = {
  '===': 'strictEqual',
  '!==': 'notStrictEqual',
  '==': 'equal',
  '!=': 'notEqual'
};

type AstNode = {
  type: string;
  range?: [number, number];
  [key: string]: unknown;
};

type RuleFixer = {
  replaceText(node: AstNode, text: string): unknown;
};

type RuleContext = {
  sourceCode: {
    getText(node: AstNode): string;
  };
  report(descriptor: { node: AstNode; message: string; fix?: (fixer: RuleFixer) => unknown }): void;
};

function isAssertCall(node: AstNode, assertIdentifiers: Set<string>): string | undefined {
  const callee = node.callee as AstNode | undefined;
  if (!callee) {
    return undefined;
  }
  if (callee.type === 'Identifier' && assertIdentifiers.has(callee.name as string)) {
    return callee.name as string;
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    (callee.object as AstNode | undefined)?.type === 'Identifier' &&
    assertIdentifiers.has((callee.object as AstNode).name as string) &&
    (callee.property as AstNode | undefined)?.type === 'Identifier' &&
    (callee.property as AstNode).name === 'ok'
  ) {
    return (callee.object as AstNode).name as string;
  }
  return undefined;
}

const preferExplicitAssertRule = {
  meta: {
    type: 'suggestion',
    fixable: 'code',
    docs: {
      description: 'Prefer explicit node:assert methods over raw assert()/assert.ok() for equality and regex checks'
    },
    schema: []
  },
  create(context: RuleContext) {
    const assertIdentifiers = new Set<string>();

    return {
      ImportDeclaration(node: AstNode) {
        const source = node.source as AstNode | undefined;
        if (!source || !ASSERT_SOURCES.has(source.value as string)) {
          return;
        }
        const specifiers = (node.specifiers as AstNode[] | undefined) ?? [];
        for (const specifier of specifiers) {
          if (specifier.type === 'ImportDefaultSpecifier' || specifier.type === 'ImportNamespaceSpecifier') {
            const local = specifier.local as AstNode | undefined;
            if (local?.type === 'Identifier' && typeof local.name === 'string') {
              assertIdentifiers.add(local.name);
            }
          }
        }
      },
      CallExpression(node: AstNode) {
        const assertName = isAssertCall(node, assertIdentifiers);
        if (!assertName) {
          return;
        }
        const callArguments = (node.arguments as AstNode[] | undefined) ?? [];
        if (callArguments.length < 1 || callArguments.length > 2) {
          return;
        }
        const firstArgument = callArguments[0];
        if (firstArgument.type === 'SpreadElement') {
          return;
        }
        const trailingMessage = callArguments.length === 2 ? `, ${context.sourceCode.getText(callArguments[1])}` : '';

        if (firstArgument.type === 'BinaryExpression') {
          const method = OPERATOR_TO_METHOD[firstArgument.operator as string];
          if (!method) {
            return;
          }
          const leftText = context.sourceCode.getText(firstArgument.left as AstNode);
          const rightText = context.sourceCode.getText(firstArgument.right as AstNode);
          context.report({
            node,
            message: `Use ${assertName}.${method}(...) instead of ${assertName}(... ${firstArgument.operator as string} ...).`,
            fix(fixer) {
              return fixer.replaceText(node, `${assertName}.${method}(${leftText}, ${rightText}${trailingMessage})`);
            }
          });
          return;
        }

        if (firstArgument.type === 'CallExpression') {
          const innerCallee = firstArgument.callee as AstNode | undefined;
          const innerArguments = (firstArgument.arguments as AstNode[] | undefined) ?? [];
          if (
            innerCallee?.type === 'MemberExpression' &&
            !innerCallee.computed &&
            (innerCallee.property as AstNode | undefined)?.type === 'Identifier' &&
            (innerCallee.property as AstNode).name === 'test' &&
            (innerCallee.object as AstNode | undefined)?.type === 'Literal' &&
            !!(innerCallee.object as AstNode).regex &&
            innerArguments.length === 1 &&
            innerArguments[0].type !== 'SpreadElement'
          ) {
            const targetText = context.sourceCode.getText(innerArguments[0]);
            const patternText = context.sourceCode.getText(innerCallee.object as AstNode);
            context.report({
              node,
              message: `Use ${assertName}.match(...) instead of ${assertName}(${patternText}.test(...)).`,
              fix(fixer) {
                return fixer.replaceText(node, `${assertName}.match(${targetText}, ${patternText}${trailingMessage})`);
              }
            });
          }
        }
      }
    };
  }
};

export default {
  meta: {
    name: 'travetto'
  },
  rules: {
    'prefer-explicit-assert': preferExplicitAssertRule
  }
};
