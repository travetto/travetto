import * as ts from 'typescript/ast';
import type * as AstFactory from 'typescript/ast/factory';
import * as tss from 'typescript/sync';

import { type TemplateLiteral, transformCast, type UnknownRecord } from '../types/shared.ts';
import { CoreUtil } from './core.ts';

const VALID_IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*$/;

const TypedObject: {
  keys<T = unknown, K extends keyof T = keyof T>(value: T): K[];
} & ObjectConstructor = Object;

const KNOWN_FNS = new Set<unknown>([String, Number, Boolean, Date, RegExp]);

const isNode = (item: unknown): item is ts.Node => typeof item === 'object' && !!item && 'kind' in item;
const isKnownFn = (value: unknown): value is Function => KNOWN_FNS.has(value);
const getPropertyName = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : CoreUtil.getNodeText(name) || undefined;

/**
 * Utilities for dealing with literals
 */
export class LiteralUtil {
  /**
   * Determine if a type is a literal type
   * @param type
   */
  static isLiteralType(type: tss.Type): type is tss.LiteralType {
    const flags = type.flags;
    return (flags & (tss.TypeFlags.BooleanLiteral | tss.TypeFlags.NumberLiteral | tss.TypeFlags.StringLiteral)) > 0;
  }

  /**
   * Convert literal to a `ts.Node` type
   */
  static fromLiteral<T extends ts.Expression>(factory: typeof AstFactory, value: T): T;
  static fromLiteral(factory: typeof AstFactory, value: undefined): ts.Identifier;
  static fromLiteral(factory: typeof AstFactory, value: null): ts.NullLiteral;
  static fromLiteral(factory: typeof AstFactory, value: object): ts.ObjectLiteralExpression;
  static fromLiteral(factory: typeof AstFactory, value: unknown[]): ts.ArrayLiteralExpression;
  static fromLiteral(factory: typeof AstFactory, value: string): ts.StringLiteral;
  static fromLiteral(factory: typeof AstFactory, value: number): ts.NumericLiteral;
  static fromLiteral(factory: typeof AstFactory, value: boolean): ts.BooleanLiteral;
  static fromLiteral(factory: typeof AstFactory, value: unknown): ts.Node {
    if (isNode(value)) {
      // If already a node
      return value;
    } else if (Array.isArray(value)) {
      value = factory.createArrayLiteralExpression(value.map(element => this.fromLiteral(factory, element)));
    } else if (value === undefined) {
      value = factory.createIdentifier('undefined');
    } else if (value === null) {
      value = factory.createKeywordExpression(ts.SyntaxKind.NullKeyword);
    } else if (typeof value === 'string') {
      value = factory.createStringLiteral(value, ts.TokenFlags.None);
    } else if (typeof value === 'number') {
      const number = factory.createNumericLiteral(`${Math.abs(value)}`, ts.TokenFlags.None);
      value = value < 0 ? factory.createPrefixUnaryExpression(ts.SyntaxKind.MinusToken, number) : number;
    } else if (typeof value === 'bigint') {
      const text = value.toString();
      value = factory.createBigIntLiteral(text.endsWith('n') ? text : `${text}n`, ts.TokenFlags.None);
    } else if (typeof value === 'boolean') {
      value = factory.createKeywordExpression(value ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword);
    } else if (value instanceof RegExp) {
      value = factory.createRegularExpressionLiteral(`/${value.source}/${value.flags ?? ''}`, ts.TokenFlags.None);
    } else if (isKnownFn(value)) {
      value = factory.createIdentifier(value.name);
    } else {
      const ov = value;
      const pairs: ts.PropertyAssignment[] = [];
      for (const key of TypedObject.keys(ov)) {
        if (ov[key] !== undefined) {
          const propertyName = VALID_IDENTIFIER_PATTERN.test(key)
            ? factory.createIdentifier(key)
            : factory.createStringLiteral(key, ts.TokenFlags.None);
          pairs.push(factory.createPropertyAssignment(undefined, propertyName, undefined, undefined, this.fromLiteral(factory, ov[key])));
        }
      }
      return factory.createObjectLiteralExpression(pairs);
    }
    return transformCast(value);
  }

  /**
   * Convert a `ts.Node` to a JS literal
   */
  static toLiteral(value: ts.NullLiteral, strict?: boolean): null;
  static toLiteral(value: ts.NumericLiteral, strict?: boolean): number;
  static toLiteral(value: ts.StringLiteral, strict?: boolean): string;
  static toLiteral(value: ts.BooleanLiteral, strict?: boolean): boolean;
  static toLiteral(value: ts.ObjectLiteralExpression, strict?: boolean): object;
  static toLiteral(value: ts.ArrayLiteralExpression, strict?: boolean): unknown[];
  static toLiteral(value: undefined, strict?: boolean): undefined;
  static toLiteral(value: ts.Node, strict?: boolean): unknown;
  static toLiteral(value?: ts.Node, strict = true): unknown {
    if (!value) {
      throw new Error('Value is not defined');
    } else if (ts.isArrayLiteralExpression(value)) {
      return value.elements.map(item => this.toLiteral(item, strict));
    } else if (ts.isIdentifier(value)) {
      if (value.text === 'undefined') {
        return undefined;
      } else if (!strict) {
        return value.text;
      }
    } else if (value.kind === ts.SyntaxKind.NullKeyword) {
      return null;
    } else if (ts.isStringLiteral(value)) {
      return value.text;
    } else if (ts.isBigIntLiteral(value)) {
      return BigInt(value.text.replace(/n$/i, ''));
    } else if (ts.isNumericLiteral(value)) {
      const txt = value.text;
      if (txt.includes('.')) {
        return parseFloat(txt);
      } else {
        return parseInt(txt, 10);
      }
    } else if (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(value.operand)) {
      const txt = value.operand.text;
      if (txt.includes('.')) {
        return -parseFloat(txt);
      } else {
        return -parseInt(txt, 10);
      }
    } else if (value.kind === ts.SyntaxKind.FalseKeyword) {
      return false;
    } else if (value.kind === ts.SyntaxKind.TrueKeyword) {
      return true;
    } else if (ts.isObjectLiteralExpression(value)) {
      const out: UnknownRecord = {};
      for (const pair of value.properties) {
        if (ts.isPropertyAssignment(pair)) {
          const key = getPropertyName(pair.name) ?? '';
          out[key] = this.toLiteral(pair.initializer, strict);
        }
      }
      return out;
    }
    if (strict) {
      throw new Error(`Not a valid input, should be a valid ts.Node: ${value.kind}`);
    }
  }

  /**
   * Extend object literal, whether JSON or ts.ObjectLiteralExpression
   */
  static extendObjectLiteral(
    factory: typeof AstFactory,
    source: object | ts.Expression,
    ...rest: (object | ts.Expression)[]
  ): ts.ObjectLiteralExpression {
    let literal = this.fromLiteral(factory, source);
    if (rest.find(item => !!item)) {
      literal = factory.createObjectLiteralExpression([
        factory.createSpreadAssignment(literal),
        ...rest.filter(item => !!item).map(expression => factory.createSpreadAssignment(this.fromLiteral(factory, expression)))
      ]);
    }
    return literal;
  }

  /**
   * Get a value from the an object expression
   */
  static getObjectValue(node: ts.Expression | undefined, key: string): ts.Expression | undefined {
    if (node && ts.isObjectLiteralExpression(node) && node.properties) {
      for (const property of node.properties) {
        if ('name' in property && property.name && getPropertyName(property.name) === key) {
          if (ts.isPropertyAssignment(property)) {
            return property.initializer;
          } else if (ts.isShorthandPropertyAssignment(property) && ts.isIdentifier(property.name)) {
            return property.name;
          }
        }
      }
    }
    return undefined;
  }

  /**
   * Flatten a template literal into a regex
   */
  static templateLiteralToRegex(template: TemplateLiteral, exact = true): string {
    const out: string[] = [];
    for (const value of template.values) {
      if (value === Number) {
        out.push('\\d+');
      } else if (value === Boolean) {
        out.push('(?:true|false)');
      } else if (value === String) {
        out.push('.+');
      } else if (typeof value === 'bigint') {
        out.push(`${value}n`);
      } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        out.push(`${value}`);
      } else {
        out.push(`(?:${this.templateLiteralToRegex(transformCast(value), false)})`);
      }
    }
    const body = out.join(template.operation === 'and' ? '' : '|');
    if (exact) {
      return `^(?:${body})$`;
    } else {
      return body;
    }
  }
}
