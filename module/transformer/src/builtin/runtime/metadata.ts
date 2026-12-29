import * as ts from 'typescript/ast';

import type { TransformerState } from '../../state.ts';
import type { Import } from '../../types/shared.ts';

export type FunctionMetadataTag = { lines: [start: number, end: number, bodyStart?: number] };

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
    try {
      const range = state.getRange(node) ?? [0, 0];
      if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) {
        const bodyStart = state.getRange(node?.body?.statements[0])?.[0];
        if (bodyStart) {
          range.push(bodyStart);
        }
      }
      return { lines: range };
    } catch {
      return { lines: [0, 0] };
    }
  }

  /**
   * Register metadata on a function
   */
  static registerFunction(state: TransformerState & MetadataInfo, node: ts.FunctionDeclaration | ts.FunctionExpression): void {
    state[RegisterImportSymbol] ??= state.importFile(this.REGISTER_IMPORT);

    const metadata = state.factory.createCallExpression(
      state.createAccess(state[RegisterImportSymbol].identifier, this.REGISTER_FN),
      undefined,
      undefined,
      [state.createIdentifier(node.name!.text), state.getModuleIdentifier()],
      ts.NodeFlags.None
    );
    state.addStatements([state.factory.createExpressionStatement(metadata)]);
  }
}
