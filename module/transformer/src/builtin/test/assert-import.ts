import * as ts from 'typescript/ast';

import { ManifestModuleUtil } from '@travetto/manifest';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';

const ASSERT_IMPORT_MAP: Record<string, string> = {
  'node:assert/strict': '@travetto/test/src/assert/strict.js',
  'assert/strict': '@travetto/test/src/assert/strict.js',
  'node:assert': '@travetto/test/src/assert/loose.js',
  assert: '@travetto/test/src/assert/loose.js'
};

/**
 * Rewrites `node:assert` and `node:assert/strict` imports in test files to `@travetto/test`'s capture proxies.
 */
export class AssertImportTransformer {
  static {
    TransformerHandler(this, this.onImport, 'before', 'import');
  }

  static onImport(state: TransformerState, node: ts.ImportDeclaration): ts.ImportDeclaration {
    if (
      !ts.isStringLiteral(node.moduleSpecifier) ||
      node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword
    ) {
      return node;
    }

    const replacement = ASSERT_IMPORT_MAP[node.moduleSpecifier.text];
    if (!replacement) {
      return node;
    }

    const moduleFile = state.importName.replace(/^(?:@[^/]+\/)?[^/]+\//, '');
    if (ManifestModuleUtil.getFileRole(moduleFile) !== 'test') {
      return node;
    }

    return state.factory.updateImportDeclaration(
      node,
      node.modifiers,
      node.importClause,
      state.factory.createStringLiteral(replacement, ts.TokenFlags.None),
      node.attributes
    );
  }
}
