import * as ts from 'typescript/ast';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';
import { MetadataRegistrationUtil } from './metadata.ts';

/**
 * Providing metadata for classes and top-level functions
 */
export class RegisterTransformer {
  static {
    TransformerHandler(this, this.registerClassMetadata, 'after', 'class');
    TransformerHandler(this, this.registerFunctionMetadata, 'before', 'function');
  }

  /**
   * Register class metadata
   */
  static registerClassMetadata(state: TransformerState, node: ts.ClassDeclaration): ts.ClassDeclaration {
    if (!MetadataRegistrationUtil.isValid(state)) {
      return node; // Exclude self
    }

    return MetadataRegistrationUtil.registerClass(state, node);
  }

  /**
   * Register top-level named functions (used by `@travetto/doc` link resolution)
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
