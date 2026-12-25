import * as ts from 'typescript/ast';

import { TransformerHandler, type TransformerState } from '@travetto/transformer';

const ASSERT_PROXY_IMPORT = '@travetto/test/src/assert/proxy.ts';

const isTestFile = (state: TransformerState): boolean => {
  const { importName, file } = state;
  if (importName.startsWith('@')) {
    return importName.split('/')[2] === 'test';
  }
  return file.includes('/test/') && !file.includes('/src/') && !file.includes('/support/');
};

const isAssertImport = (node: ts.Node): node is ts.ImportDeclaration =>
  ts.isImportDeclaration(node) &&
  node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword &&
  ts.isStringLiteral(node.moduleSpecifier) &&
  (node.moduleSpecifier.text === 'node:assert' || node.moduleSpecifier.text === 'assert');

/**
 * Rewrite `node:assert` imports in test files to the `@travetto/test` assert proxy
 * so pass/fail assertion events are captured without rewriting call sites.
 */
export class AssertImportTransformer {
  static {
    TransformerHandler(this, this.rewriteAssertImport, 'before', 'file');
  }

  static rewriteAssertImport(state: TransformerState, node: ts.SourceFile): ts.SourceFile {
    if (!isTestFile(state)) {
      return node;
    }

    let changed = false;
    const statements = node.statements.map(statement => {
      if (isAssertImport(statement)) {
        changed = true;
        return state.factory.updateImportDeclaration(
          statement,
          statement.modifiers,
          statement.importClause,
          state.factory.createStringLiteral(ASSERT_PROXY_IMPORT, ts.TokenFlags.None),
          statement.attributes
        );
      }
      return statement;
    });

    return changed ? state.factory.updateSourceFile(node, statements, node.endOfFileToken) : node;
  }
}
