import * as ts from 'typescript/ast';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';
import { MetadataRegistrationUtil } from './metadata.ts';

/**
 * Providing metadata for top-level named functions (used by `@travetto/doc` link resolution)
 */
export class RegisterTransformer {
  static {
    TransformerHandler(this, this.registerFunctionMetadata, 'before', 'function');
  }

  /**
   * Register top-level named functions
   */
  static registerFunctionMetadata(state: TransformerState, node: ts.FunctionDeclaration | ts.FunctionExpression): typeof node {
    if (!MetadataRegistrationUtil.isValid(state) || !ts.isFunctionDeclaration(node)) {
      return node;
    }

    if (node.name && node.parent && ts.isSourceFile(node.parent)) {
      MetadataRegistrationUtil.registerFunction(state, node);
    }
    return node;
  }
}
