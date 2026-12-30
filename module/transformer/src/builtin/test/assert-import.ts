import * as ts from 'typescript/ast';

import { ManifestModuleUtil } from '@travetto/manifest';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';

const ASSERT_SPECIFIERS = new Set(['node:assert/strict', 'assert/strict', 'node:assert', 'assert']);
const ASSERT_PROXY_IMPORT = '@travetto/test/src/assert/proxy.js';

/**
 * Rewrites `node:assert` / `node:assert/strict` imports in test files to `@travetto/test`'s capture proxy.
 */
export class AssertImportTransformer {
  static {
    TransformerHandler(this, this.onImport, 'before', 'import');
  }

  static onImport(state: TransformerState, node: ts.ImportDeclaration): ts.ImportDeclaration {
    if (!ts.isStringLiteral(node.moduleSpecifier) || node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) {
      return node;
    }

    if (!ASSERT_SPECIFIERS.has(node.moduleSpecifier.text)) {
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
      state.factory.createStringLiteral(ASSERT_PROXY_IMPORT, ts.TokenFlags.None),
      node.attributes
    );
  }
}
