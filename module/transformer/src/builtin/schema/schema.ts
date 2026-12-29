import * as ts from 'typescript/ast';

import { TransformerHandler } from '../../register.ts';
import type { TransformerState } from '../../state.ts';
import { CoreUtil } from '../../util/core.ts';
import { DeclarationUtil } from '../../util/declaration.ts';
import { DecoratorUtil } from '../../util/decorator.ts';
import { DocUtil } from '../../util/doc.ts';
import { SchemaTransformUtil } from './util.ts';

const SCHEMA_SCOPE = '@travetto/schema';
const CONSTRUCTOR_PROPERTY = 'CONSTRUCTOR';
const InSchema = Symbol();
const IsOptIn = Symbol();
const AccessorsSymbol = Symbol();
const GettersSymbol = Symbol();
const AutoEnrollMethods = Symbol();

interface AutoState {
  [InSchema]?: boolean;
  [IsOptIn]?: boolean;
  [AutoEnrollMethods]?: Set<string>;
  [AccessorsSymbol]?: Set<string>;
  [GettersSymbol]?: Set<string>;
}

/**
 * Processes `@Schema` to register class as a valid Schema
 */
export class SchemaTransformer {
  static {
    TransformerHandler(this, this.startSchema, 'before', 'class', ['Schema']);
    TransformerHandler(this, this.finalizeSchema, 'after', 'class', ['Schema']);
    TransformerHandler(this, this.processSchemaMethod, 'before', 'method');
    TransformerHandler(this, this.processSchemaMethod, 'before', 'static-method');
    TransformerHandler(this, this.processSchemaField, 'before', 'property');
    TransformerHandler(this, this.processSchemaGetter, 'before', 'getter');
    TransformerHandler(this, this.processSchemaSetter, 'before', 'setter');
  }

  static #tag(state: TransformerState, node: ts.Node): { lines: [start: number, end: number, bodyStart?: number] } {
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

  static isInvisible(state: AutoState & TransformerState, node: ts.Declaration, isStatic?: boolean): boolean {
    if (!state[InSchema] && !isStatic) {
      return true;
    }

    const ignore = state.findDecorator(SCHEMA_SCOPE, node, 'Ignore');
    if (ignore) {
      return true;
    }

    const manuallyOpted = !!(
      state.findDecorator(SCHEMA_SCOPE, node, 'Input') ??
      state.findDecorator(SCHEMA_SCOPE, node, 'Field') ??
      state.findDecorator(SCHEMA_SCOPE, node, 'Method')
    );
    if (manuallyOpted) {
      return false;
    }
    if (ts.isMethodDeclaration(node)) {
      if (!node.body || !state[AutoEnrollMethods]?.has(state.getText(node.name))) {
        return true;
      }
    }
    if (state[IsOptIn] || !DeclarationUtil.isPublic(node)) {
      return true;
    }
    return false;
  }

  /**
   * Track schema on start
   */
  static startSchema(state: AutoState & TransformerState, node: ts.ClassDeclaration): ts.ClassDeclaration {
    state[AccessorsSymbol] = new Set();
    state[GettersSymbol] = new Set();
    state[AutoEnrollMethods] = new Set();
    state[InSchema] = true;

    // Determine auto enrol methods
    for (const item of state.getDecoratorList(node)) {
      if (item.targets?.includes(`${SCHEMA_SCOPE}:Schema`)) {
        state[IsOptIn] ||= item.options?.includes('opt-in') ?? false;
        const methodEnrolls =
          item.options?.filter(option => option.startsWith('method:'))?.map(option => option.replace('method:', '')) ?? [];
        for (const method of methodEnrolls) {
          state[AutoEnrollMethods].add(method);
        }
      }
    }

    return node;
  }

  /**
   * Mark the end of the schema, document
   */
  static finalizeSchema(state: AutoState & TransformerState, node: ts.ClassDeclaration): ts.ClassDeclaration {
    const comments = DocUtil.describeDocs(node);

    const existing = state.findDecorator(SCHEMA_SCOPE, node, 'Schema', SchemaTransformUtil.SCHEMA_IMPORT);
    const cons = node.members.find(member => ts.isConstructorDeclaration(member));

    const attrs: Record<string, string | boolean | ts.Expression | number | object | unknown[] | undefined> = {};

    if (comments.description) {
      attrs.description = comments.description;
      attrs.examples = comments.examples;
    }

    const moduleIdentifier = state.getModuleIdentifier();
    attrs.lines = this.#tag(state, node).lines;
    attrs.module = state.factory.createElementAccessExpression(moduleIdentifier, undefined, state.fromLiteral(0), ts.NodeFlags.None);
    attrs.relativePath = state.factory.createElementAccessExpression(moduleIdentifier, undefined, state.fromLiteral(1), ts.NodeFlags.None);
    if (CoreUtil.isAbstract(node)) {
      attrs.abstract = true;
    }

    // Extract all interfaces
    const interfaces: ts.Node[] = [];
    for (const clause of node.heritageClauses ?? []) {
      if (clause.token === ts.SyntaxKind.ImplementsKeyword) {
        for (const typeExpression of clause.types) {
          const resolvedType = state.resolveType(typeExpression);
          if (resolvedType.key === 'managed') {
            interfaces.push(state.getOrImport(resolvedType));
          } else if (resolvedType.key === 'foreign') {
            interfaces.push(state.getForeignTarget(resolvedType));
          }
        }
      }
    }

    if (interfaces.length > 0) {
      attrs.interfaces = interfaces;
    }

    if (cons) {
      attrs.methods = {
        [CONSTRUCTOR_PROPERTY]: {
          parameters: cons.parameters
            .map((parameter, i) => SchemaTransformUtil.computeInputDecoratorParams(state, parameter, { index: i }))
            .map(expr => state.extendObjectLiteral({}, ...expr))
        }
      };
    }

    let params = DecoratorUtil.getArguments(existing) ?? [];
    if (Object.keys(attrs).length) {
      params = [...params, state.fromLiteral(attrs)];
    }

    let newMembers = node.members;
    const accessors = state[GettersSymbol] ? [...state[GettersSymbol]] : [];
    if (accessors.length > 0) {
      node = DeclarationUtil.ensureConstructor(state.factory, node);

      const accessorStatements = accessors.map(accessorName => SchemaTransformUtil.createAccessorDefineProperty(state, accessorName));

      const consIndex = node.members.findIndex(member => ts.isConstructorDeclaration(member));
      const consNode = node.members[consIndex] as ts.ConstructorDeclaration;
      const insertIndex = DeclarationUtil.getConstructorInsertIndex(consNode);
      const newStatements = [
        ...(consNode.body?.statements.slice(0, insertIndex) ?? []),
        ...accessorStatements,
        ...(consNode.body?.statements.slice(insertIndex) ?? [])
      ];
      const updatedCons = state.factory.updateConstructorDeclaration(
        consNode,
        consNode.modifiers,
        consNode.typeParameters,
        consNode.parameters,
        consNode.type,
        state.factory.createBlock(newStatements, true)
      );
      newMembers = state.factory.createNodeArray([...node.members.slice(0, consIndex), updatedCons, ...node.members.slice(consIndex + 1)]);
    }

    delete state[InSchema];
    delete state[IsOptIn];
    delete state[AccessorsSymbol];
    delete state[GettersSymbol];
    delete state[AutoEnrollMethods];

    return state.factory.updateClassDeclaration(
      node,
      DecoratorUtil.spliceDecorators(node, existing, [state.createDecorator(SchemaTransformUtil.SCHEMA_IMPORT, 'Schema', ...params)]),
      node.name,
      node.typeParameters,
      node.heritageClauses,
      newMembers
    );
  }

  /**
   * Handle explicitly registered methods
   */
  static processSchemaMethod(state: TransformerState & AutoState, node: ts.MethodDeclaration): ts.MethodDeclaration {
    if (this.isInvisible(state, node, DeclarationUtil.isStatic(node)) && !state[AutoEnrollMethods]?.has(state.getText(node.name))) {
      return node;
    }

    const existing = state.findDecorator(SCHEMA_SCOPE, node, 'Method', SchemaTransformUtil.METHOD_IMPORT);
    const comments = DocUtil.describeDocs(node);
    const params = DecoratorUtil.getArguments(existing) ?? [];

    if (comments.description) {
      params.unshift(state.fromLiteral({ description: comments.description }));
    }
    if (DeclarationUtil.isStatic(node)) {
      params.push(state.fromLiteral({ isStatic: true }));
    }
    params.push(state.fromLiteral(this.#tag(state, node)));
    params.push(...SchemaTransformUtil.computeReturnTypeDecoratorParams(state, node));

    return state.factory.updateMethodDeclaration(
      node,
      DecoratorUtil.spliceDecorators(node, existing, [state.createDecorator(SchemaTransformUtil.METHOD_IMPORT, 'Method', ...params)]),
      node.asteriskToken,
      node.name,
      node.postfixToken,
      node.typeParameters,
      node.parameters.map((parameter, i) => SchemaTransformUtil.computeInput(state, parameter, { index: i })),
      node.type,
      node.body
    );
  }

  /**
   * Handle all properties, while in schema
   */
  static processSchemaField(state: TransformerState & AutoState, node: ts.PropertyDeclaration): ts.PropertyDeclaration {
    if (this.isInvisible(state, node)) {
      return node;
    }
    return SchemaTransformUtil.computeInput(state, node);
  }

  /**
   * Handle getters
   */
  static processSchemaGetter(state: TransformerState & AutoState, node: ts.GetAccessorDeclaration): ts.GetAccessorDeclaration {
    if (this.isInvisible(state, node) || DeclarationUtil.isStatic(node)) {
      return node;
    }
    const name = state.getText(node.name);
    state[GettersSymbol]?.add(name);
    if (state[AccessorsSymbol]?.has(name)) {
      return node;
    } else {
      state[AccessorsSymbol]?.add(name);
      return SchemaTransformUtil.computeInput(state, node);
    }
  }

  /**
   * Handle setters
   */
  static processSchemaSetter(state: TransformerState & AutoState, node: ts.SetAccessorDeclaration): ts.SetAccessorDeclaration {
    if (this.isInvisible(state, node) || DeclarationUtil.isStatic(node)) {
      return node;
    }
    const name = state.getText(node.name);
    if (state[AccessorsSymbol]?.has(name)) {
      return node;
    } else {
      state[AccessorsSymbol]?.add(name);
      return SchemaTransformUtil.computeInput(state, node);
    }
  }
}
