import * as ts from 'typescript/ast';

import { CoreUtil, type Import, SystemUtil, type TransformerState } from '@travetto/transformer';

import type { FunctionMetadataTag } from '../../src/function.ts';

const RegisterImportSymbol = Symbol();

interface MetadataInfo {
  [RegisterImportSymbol]?: Import;
}

/**
 * Utils for registering function/class metadata at compile time
 */
export class MetadataRegistrationUtil {
  static REGISTER_IMPORT = '@travetto/runtime/src/function.ts';
  static REGISTER_FN = 'registerFunction';

  static isValid({ importName: imp }: TransformerState): boolean {
    return imp !== this.REGISTER_IMPORT;
  }

  static tag(state: TransformerState, node: ts.Node): FunctionMetadataTag {
    const text = state.getText(node);
    const hash = SystemUtil.naiveHash(text);
    try {
      const range = state.getRange(node) ?? [0, 0];
      if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) {
        const bodyStart = state.getRange(node?.body?.statements[0])?.[0];
        if (bodyStart) {
          range.push(bodyStart);
        }
      }
      return { hash, lines: range };
    } catch {
      return { hash, lines: [0, 0] };
    }
  }

  /**
   * Register metadata on a function
   */
  static registerFunction(
    state: TransformerState & MetadataInfo,
    node: ts.FunctionDeclaration | ts.FunctionExpression,
    source?: ts.FunctionDeclaration | ts.FunctionExpression | ts.InterfaceDeclaration | ts.TypeAliasDeclaration
  ): void {
    // If we have a class like function
    state[RegisterImportSymbol] ??= state.importFile(this.REGISTER_IMPORT);

    const tag = this.tag(state, source ?? node);
    const metadata = state.factory.createCallExpression(
      state.createAccess(state[RegisterImportSymbol].identifier, this.REGISTER_FN),
      undefined,
      undefined,
      [state.createIdentifier(node.name!.text), state.getModuleIdentifier(), state.fromLiteral(tag)],
      ts.NodeFlags.None
    );
    state.addStatements([state.factory.createExpressionStatement(metadata)]);
  }

  /**
   * Register metadata on a class
   */
  static registerClass(
    state: TransformerState & MetadataInfo,
    node: ts.ClassDeclaration,
    cls: FunctionMetadataTag,
    methods?: Record<string, FunctionMetadataTag>
  ): ts.ClassDeclaration {
    state[RegisterImportSymbol] ??= state.importFile(this.REGISTER_IMPORT);

    const metadata = state.factory.createCallExpression(
      state.createAccess(state[RegisterImportSymbol].identifier, this.REGISTER_FN),
      undefined,
      undefined,
      [
        state.factory.createKeywordExpression(ts.SyntaxKind.ThisKeyword),
        state.getModuleIdentifier(),
        state.fromLiteral(cls),
        state.extendObjectLiteral(methods ?? {}),
        state.fromLiteral(CoreUtil.isAbstract(node))
      ],
      ts.NodeFlags.None
    );

    return state.factory.updateClassDeclaration(node, node.modifiers, node.name, node.typeParameters, node.heritageClauses, [
      state.factory.createClassStaticBlockDeclaration(
        undefined,
        state.factory.createBlock([state.factory.createExpressionStatement(metadata)])
      ),
      ...node.members
    ]);
  }
}
