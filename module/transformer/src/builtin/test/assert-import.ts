import * as ts from 'typescript/ast';

import { ManifestModuleUtil } from '@travetto/manifest';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';

const ASSERT_SPECIFIERS = new Set(['node:assert/strict', 'assert/strict', 'node:assert', 'assert']);
const ASSERT_PROXY_IMPORT = '@travetto/test/src/assert/proxy.js';

/**
 * Rewrites `node:assert/strict` imports in test files to `@travetto/test`'s capture proxy.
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

    const { factory } = state;
    const moduleSpecifier = factory.createStringLiteral(ASSERT_PROXY_IMPORT, ts.TokenFlags.None);
    const clause = node.importClause;

    if (!clause) {
      return factory.updateImportDeclaration(node, node.modifiers, undefined, moduleSpecifier, node.attributes);
    }

    const bindings = clause.namedBindings;
    if (!bindings) {
      return factory.updateImportDeclaration(node, node.modifiers, clause, moduleSpecifier, node.attributes);
    }

    // Namespace import: `import * as assert from 'node:assert/strict'` -> default import
    if (ts.isNamespaceImport(bindings)) {
      const defaultClause = factory.updateImportClause(clause, bindings.name, undefined);
      return factory.updateImportDeclaration(node, node.modifiers, defaultClause, moduleSpecifier, node.attributes);
    }

    // Named imports: rewrite to default import + `const { ... } = <defaultName>`
    const valueElements = bindings.elements.filter(element => !element.isTypeOnly);
    const defaultName = clause.name ?? (valueElements.length > 0 ? factory.createUniqueName('Δassert') : undefined);
    const defaultClause = defaultName ? factory.updateImportClause(clause, defaultName, undefined) : undefined;

    if (defaultName && valueElements.length > 0) {
      const bindingElements = valueElements.map(element =>
        factory.createBindingElement(undefined, element.propertyName, element.name, undefined)
      );
      const destructure = factory.createVariableStatement(
        undefined,
        factory.createVariableDeclarationList(
          [factory.createVariableDeclaration(factory.createObjectBindingPattern(bindingElements), undefined, undefined, defaultName)],
          ts.NodeFlags.Const
        )
      );
      const insertIndex = state.source.statements.indexOf(node) + 1;
      const existing = state.added.get(insertIndex) ?? [];
      existing.push(destructure);
      state.added.set(insertIndex, existing);
    }

    return factory.updateImportDeclaration(node, node.modifiers, defaultClause, moduleSpecifier, node.attributes);
  }
}
