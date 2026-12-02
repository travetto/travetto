import * as ts from '../ast/index.ts';
import type { DeclDocumentation } from '../types/shared.ts';
import { CoreUtil } from './core.ts';
import { DeclarationUtil } from './declaration.ts';

type TagLookup = (symbol: ts.Symbol) => readonly ts.JSDocTagInfo[];

/**
 * Utilities for dealing with docs
 */
export class DocUtil {
  static #tagLookup?: TagLookup;

  /**
   * Register the active snapshot's cached JSDoc tag lookup
   */
  static setTagLookup(lookup?: TagLookup): void {
    this.#tagLookup = lookup;
  }

  static #getSymbolTags(target: ts.Type | ts.Symbol): readonly ts.JSDocTagInfo[] {
    const symbol = CoreUtil.getSymbol(target);
    return symbol ? (this.#tagLookup?.(symbol) ?? []) : [];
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
   * Read JS Docs from a `ts.Node` or `ts.Type`
   */
  static describeDocs(node: ts.Node | ts.Type): DeclDocumentation {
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

      if (!ts.isRemoteNode(toDescribe)) {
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
    return ts.isRemoteNode(original) ? ts.getJSDocTags(original).filter(tag => tag.tagName.text === name) : [];
  }

  /**
   * Read JS Doc tags for a node, type, or symbol
   */
  static readDocTag(target: ts.Node | ts.Type | ts.Symbol, name: string): string[] {
    if ('kind' in target) {
      return this.#getNodeDocTags(target, name)
        .map(tag => this.getDocComment(tag, '') ?? '')
        .filter(text => !!text);
    }
    return this.#getSymbolTags(target)
      .filter(tag => tag.name === name && !!tag.text)
      .map(tag => tag.text!);
  }

  /**
   * Has JS Doc tags for a node, type, or symbol
   */
  static hasDocTag(target: ts.Node | ts.Type | ts.Symbol, name: string): boolean {
    if ('kind' in target) {
      return this.#getNodeDocTags(target, name).length > 0;
    }
    return this.#getSymbolTags(target).some(tag => tag.name === name);
  }

  /**
   * Read augments information
   * @param type
   */
  static readAugments(type: ts.Type | ts.Symbol): string[] {
    return this.readDocTag(type, 'augments').map(line => line.replace(/^.*?([^` ]+).*?$/, (_, b) => b));
  }

  /**
   * Read example information
   * @param type
   */
  static readExample(type: ts.Type | ts.Symbol): string[] {
    return this.readDocTag(type, 'example').map(line => line.replace(/^.*?([^` ]+).*?$/, (_, b) => b));
  }
}
