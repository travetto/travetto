import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import type { DeclDocumentation } from '../types/shared.ts';
import { CoreUtil } from './core.ts';
import { DeclarationUtil } from './declaration.ts';

const checkerTagCache = new WeakMap<tss.Checker, Map<number, readonly tss.JSDocTagInfo[]>>();

/**
 * Utilities for dealing with docs
 */
export class DocUtil {
  static #getSymbolTags(target: tss.Type | tss.Symbol, checker: tss.Checker): readonly tss.JSDocTagInfo[] {
    const symbol = CoreUtil.getSymbol(target);
    if (!symbol) {
      return [];
    }
    const cache = checkerTagCache.getOrInsertComputed(checker, () => new Map());
    return cache.getOrInsertComputed(symbol.id, () => symbol.getJsDocTags(checker));
  }
  /**
   * See if node has js docs
   */
  static hasJSDoc(node: ts.Node): node is ts.Node & { jsDoc: readonly ts.JSDoc[] } {
    return 'jsDoc' in node && node.jsDoc !== null && node.jsDoc !== undefined && Array.isArray(node.jsDoc) && node.jsDoc.length > 0;
  }

  /**
   * Read doc comment for node
   */
  static getDocComment(node: ts.JSDoc | ts.JSDocTag, def?: string): string | undefined {
    const text = typeof node.comment === 'string' ? node.comment : ts.getTextOfJSDocComment(node.comment);
    return text || def;
  }

  /**
   * Read JS Docs from a `ts.Node` or `tss.Type`
   */
  static describeDocs(node: ts.Node | tss.Type): DeclDocumentation {
    let toDescribe: ts.Node | undefined = node && !('kind' in node) ? DeclarationUtil.getOptionalPrimaryDeclarationNode(node) : node;

    const out: DeclDocumentation = {
      description: undefined,
      return: undefined,
      examples: undefined,
      params: []
    };

    if (toDescribe) {
      while (!this.hasJSDoc(toDescribe) && CoreUtil.hasOriginal(toDescribe)) {
        toDescribe = ts.getOriginalNode(toDescribe);
      }

      if (!tss.isRemoteNode(toDescribe)) {
        return out;
      }

      const tags = ts.getJSDocTags(toDescribe);

      const docs = this.hasJSDoc(toDescribe) ? toDescribe.jsDoc : undefined;

      if (docs?.length) {
        const top = docs.at(-1)!;
        if (ts.isJSDoc(top)) {
          out.description = this.getDocComment(top, out.description);
        }
      }

      if (tags?.length) {
        for (const tag of tags) {
          if (ts.isJSDocReturnTag(tag)) {
            out.return = this.getDocComment(tag, out.return);
          } else if (ts.isJSDocParameterTag(tag)) {
            out.params!.push({
              name: tag.name?.getText(),
              description: this.getDocComment(tag, '')!
            });
          } else if (tag.tagName.text === 'example') {
            (out.examples ??= []).push(this.getDocComment(tag, '')!);
          }
        }
      }
    }
    return out;
  }

  static #getNodeDocTags(node: ts.Node, name: string): readonly ts.JSDocTag[] {
    const original = ts.getOriginalNode(node);
    return tss.isRemoteNode(original) ? ts.getJSDocTags(original).filter(tag => tag.tagName.text === name) : [];
  }

  /**
   * Read JS Doc tags for a node
   */
  static readDocTag(node: ts.Node, name: string): string[] {
    return this.#getNodeDocTags(node, name)
      .map(tag => this.getDocComment(tag, '') ?? '')
      .filter(text => !!text);
  }

  /**
   * Read JS Doc tags for a type or symbol
   */
  static readDocTagType(target: tss.Type | tss.Symbol, name: string, checker: tss.Checker): string[] {
    return this.#getSymbolTags(target, checker)
      .filter(tag => tag.name === name && !!tag.text)
      .map(tag => tag.text!);
  }

  /**
   * Has JS Doc tags for a node
   */
  static hasDocTag(node: ts.Node, name: string): boolean {
    return this.#getNodeDocTags(node, name).length > 0;
  }

  /**
   * Has JS Doc tags for a type or symbol
   */
  static hasDocTagType(target: tss.Type | tss.Symbol, name: string, checker: tss.Checker): boolean {
    return this.#getSymbolTags(target, checker).some(tag => tag.name === name);
  }

  /**
   * Extract a quoted token from a JS Doc tag value
   */
  static extractQuoted(line: string): string {
    return line.replace(/^.{0,10}?([^` ]{0,100}).{0,10}?$/, (_, value) => value);
  }
}
