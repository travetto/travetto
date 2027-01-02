import { addMapping, GenMapping, setSourceContent, toEncodedMap } from '@jridgewell/gen-mapping';
import { eachMapping, originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import MagicString from 'magic-string';
import * as ts from 'typescript/ast';
import * as tss from 'typescript/sync';

import { ManifestExtensionUtil } from '@travetto/manifest';

export interface SourceMapMetadata {
  outputFileName: string;
  sourceRoot?: string;
  relativeSourcePath: string;
}

type PatchEdit =
  | { kind: 'overwrite'; start: number; end: number; node: ts.Node; suffix?: string }
  | { kind: 'prepend'; index: number; nodes: readonly ts.Node[]; prefix?: string; suffix?: string; separator?: string }
  | { kind: 'append-left'; index: number; nodes: readonly ts.Node[]; prefix?: string; suffix?: string; separator?: string }
  | { kind: 'append'; index: number; nodes: readonly ts.Node[]; prefix?: string; suffix?: string; separator?: string }
  | { kind: 'overwrite-nodes'; start: number; end: number; nodes: readonly ts.Node[]; separator: string }
  | { kind: 'remove'; start: number; end: number };

export interface PatchTranspileResult {
  outputText: string;
  sourceMapText?: string;
  usedFallback: boolean;
}

interface HasModifiersNode extends ts.Node {
  modifiers?: ts.NodeArray<ts.ModifierLike>;
}

type FunctionLikeNode =
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration
  | ts.GetAccessorDeclaration
  | ts.SetAccessorDeclaration
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction;

const isFunctionLike = (node: ts.Node): node is FunctionLikeNode =>
  ts.isMethodDeclaration(node) ||
  ts.isConstructorDeclaration(node) ||
  ts.isGetAccessorDeclaration(node) ||
  ts.isSetAccessorDeclaration(node) ||
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node);

const LEADING_JSX_PRAGMA_PATTERN = /^\s*(?:\/\*(?:[^*]|\*(?!\/)){0,500}?@jsx[^\n*]{0,200}?\*\/\s*){1,16}/;
const NODE_MODULE_KINDS = new Set<tss.ModuleKind | undefined>([
  tss.ModuleKind.Node16,
  tss.ModuleKind.Node18,
  tss.ModuleKind.Node20,
  tss.ModuleKind.NodeNext
]);

/**
 * Patches transformed AST subtrees onto original source text via MagicString
 * and composes the resulting patch source map with TS 7.1 `transpileModule` output.
 */
export class AstPatcher {
  /**
   * Patch transformed AST onto original source, transpile to JS, and compose exact source map
   */
  static patchAndTranspile(
    api: tss.API,
    originalSourceFile: ts.SourceFile,
    transformedSourceFile: ts.SourceFile,
    compilerOptions: tss.RawCompilerOptions,
    metadata: SourceMapMetadata
  ): PatchTranspileResult {
    let patchedCode: string | undefined;
    let patchMapJson: string | undefined;
    let usedFallback = false;

    if (transformedSourceFile === originalSourceFile) {
      patchedCode = originalSourceFile.text;
    } else {
      try {
        const collector = new AstPatcher(originalSourceFile);
        collector.#collectSourceFile(transformedSourceFile, originalSourceFile);
        if (collector.#edits.length === 0) {
          patchedCode = originalSourceFile.text;
        } else {
          const result = collector.#applyEdits(api, metadata.relativeSourcePath);
          patchedCode = result.code;
          patchMapJson = result.mapJson;
        }
      } catch {
        usedFallback = true;
      }

      if (patchedCode === undefined) {
        usedFallback = true;
        const printedRaw = api.printer.printFile(transformedSourceFile, { preserveSourceNewlines: true });
        const leadingJsxPragmas = originalSourceFile.text.match(LEADING_JSX_PRAGMA_PATTERN)?.[0]?.trim();
        patchedCode =
          leadingJsxPragmas && !printedRaw.trimStart().startsWith(leadingJsxPragmas) ? `${leadingJsxPragmas}\n${printedRaw}` : printedRaw;
      }
    }

    // transpileModule does not inspect package.json "type": "module", so Node* module kinds
    // default to CommonJS emit unless explicitly overridden to ESNext for non-CommonJS files.
    const transpileOptions: tss.RawCompilerOptions =
      NODE_MODULE_KINDS.has(compilerOptions.module) &&
      ManifestExtensionUtil.getExtensionMetadata(originalSourceFile.fileName)?.flavor !== 'commonjs'
        ? { ...compilerOptions, module: tss.ModuleKind.ESNext }
        : compilerOptions;

    const transpiled = api.transpileModule(patchedCode, {
      fileName: originalSourceFile.fileName,
      compilerOptions: transpileOptions
    });

    if (!transpiled.sourceMapText) {
      return { outputText: transpiled.outputText, usedFallback };
    }

    const composedMapText =
      !usedFallback && patchMapJson
        ? this.#composeSourceMaps(
            patchMapJson,
            transpiled.sourceMapText,
            metadata,
            compilerOptions.inlineSources ? originalSourceFile.text : undefined
          )
        : this.formatSourceMap(transpiled.sourceMapText, metadata);

    return {
      outputText: transpiled.outputText,
      sourceMapText: composedMapText,
      usedFallback
    };
  }

  static #composeSourceMaps(patchMapJson: string, transpileMapJson: string, metadata: SourceMapMetadata, sourceContent?: string): string {
    try {
      const patchTrace = new TraceMap(patchMapJson);
      const transpileTrace = new TraceMap(transpileMapJson);
      const generator = new GenMapping({
        file: metadata.outputFileName,
        ...(metadata.sourceRoot ? { sourceRoot: metadata.sourceRoot } : {})
      });
      if (sourceContent !== undefined) {
        setSourceContent(generator, metadata.relativeSourcePath, sourceContent);
      }

      eachMapping(transpileTrace, mapping => {
        if (mapping.originalLine === null || mapping.originalColumn === null) {
          return;
        }
        const traced = originalPositionFor(patchTrace, {
          line: mapping.originalLine,
          column: mapping.originalColumn
        });
        if (traced.line !== null && traced.column !== null) {
          const resolvedName = mapping.name ?? traced.name;
          if (resolvedName) {
            addMapping(generator, {
              generated: { line: mapping.generatedLine, column: mapping.generatedColumn },
              source: metadata.relativeSourcePath,
              original: { line: traced.line, column: traced.column },
              name: resolvedName
            });
          } else {
            addMapping(generator, {
              generated: { line: mapping.generatedLine, column: mapping.generatedColumn },
              source: metadata.relativeSourcePath,
              original: { line: traced.line, column: traced.column }
            });
          }
        }
      });

      return JSON.stringify(toEncodedMap(generator));
    } catch {
      return this.formatSourceMap(transpileMapJson, metadata);
    }
  }

  /**
   * Normalize source map file, sourceRoot, and sources fields for workspace output
   */
  static formatSourceMap(rawMapText: string, metadata: SourceMapMetadata): string {
    try {
      const parsed = JSON.parse(rawMapText) as {
        version: number;
        file?: string;
        sourceRoot?: string;
        sources?: string[];
        names?: string[];
        mappings: string;
      };
      parsed.file = metadata.outputFileName;
      if (metadata.sourceRoot) {
        parsed.sourceRoot = metadata.sourceRoot;
      } else {
        delete parsed.sourceRoot;
      }
      parsed.sources = [metadata.relativeSourcePath];
      return JSON.stringify(parsed);
    } catch {
      return rawMapText;
    }
  }

  #sourceFile: ts.SourceFile;
  #edits: PatchEdit[] = [];

  /** @private */
  constructor(sourceFile: ts.SourceFile) {
    this.#sourceFile = sourceFile;
  }

  #start(node: ts.Node): number {
    return node.getStart(this.#sourceFile);
  }

  #pushOverwrite(node: ts.Node, original: ts.Node): void {
    this.#edits.push({
      kind: 'overwrite',
      start: this.#start(original),
      end: original.end,
      node
    });
  }

  #collectSourceFile(transformed: ts.SourceFile, original: ts.SourceFile): void {
    if (transformed === original) {
      return;
    }
    this.#collectList(transformed.statements, original.statements, this.#sourceFile.text.length, true);
  }

  #collectList(
    transformedList: readonly ts.Node[],
    originalList: readonly ts.Node[],
    emptyInsertPosition: number,
    isSourceFile = false
  ): void {
    const originalSet = new Set(originalList);
    const keptOriginals = new Set<ts.Node>();
    let pendingInserts: ts.Node[] = [];
    let lastMatchedOriginal: ts.Node | undefined;

    for (const item of transformedList) {
      const original = ts.getOriginalNode(item);
      if (originalSet.has(original) && !keptOriginals.has(original)) {
        keptOriginals.add(original);
        if (pendingInserts.length > 0) {
          this.#edits.push({
            kind: 'prepend',
            index: this.#start(original),
            nodes: pendingInserts,
            suffix: '\n'
          });
          pendingInserts = [];
        }
        if (item !== original) {
          this.#collectNode(item, original);
        }
        lastMatchedOriginal = original;
      } else {
        pendingInserts.push(item);
      }
    }

    if (pendingInserts.length > 0) {
      if (lastMatchedOriginal) {
        this.#edits.push({
          kind: 'append',
          index: lastMatchedOriginal.end,
          nodes: pendingInserts,
          prefix: '\n'
        });
      } else if (isSourceFile && originalList.length > 0) {
        // All original top-level statements were removed (e.g., `import type`); prepend at first statement start
        // so leading `/** @jsxImportSource ... */` pragmas stay on line 1.
        this.#edits.push({
          kind: 'prepend',
          index: this.#start(originalList[0]),
          nodes: pendingInserts,
          suffix: '\n'
        });
      } else {
        this.#edits.push({
          kind: 'append',
          index: emptyInsertPosition,
          nodes: pendingInserts,
          prefix: '\n',
          suffix: '\n'
        });
      }
    }

    for (const original of originalList) {
      if (!keptOriginals.has(original)) {
        this.#edits.push({
          kind: 'remove',
          start: this.#start(original),
          end: original.end
        });
      }
    }
  }

  #collectModifiers(transformed: HasModifiersNode, original: HasModifiersNode): void {
    const newModifiers = transformed.modifiers;
    const oldModifiers = original.modifiers;
    if (newModifiers === oldModifiers) {
      return;
    }

    const newCount = newModifiers?.length ?? 0;
    const oldCount = oldModifiers?.length ?? 0;
    if (newCount === 0 && oldCount === 0) {
      return;
    }

    if (oldCount > 0 && newCount > 0) {
      const changed = newCount !== oldCount || newModifiers!.some((modifier, index) => modifier !== oldModifiers![index]);
      if (!changed) {
        return;
      }
      this.#edits.push({
        kind: 'overwrite-nodes',
        start: this.#start(oldModifiers![0]),
        end: oldModifiers![oldCount - 1].end,
        nodes: newModifiers!,
        separator: ' '
      });
    } else if (oldCount > 0 && newCount === 0) {
      this.#edits.push({
        kind: 'remove',
        start: this.#start(oldModifiers![0]),
        end: oldModifiers![oldCount - 1].end
      });
    } else if (newCount > 0) {
      // Attach inserted modifiers immediately to the left of the declaration, AFTER any list-level prepends at the same offset
      this.#edits.push({
        kind: 'append-left',
        index: this.#start(original),
        nodes: newModifiers!,
        suffix: ' ',
        separator: ' '
      });
    }
  }

  #collectFunctionLike(transformed: FunctionLikeNode, original: FunctionLikeNode): void {
    if (transformed.parameters !== original.parameters) {
      if (transformed.parameters.length !== original.parameters.length) {
        this.#pushOverwrite(transformed, original);
        return;
      }
      for (let i = 0; i < transformed.parameters.length; i += 1) {
        if (transformed.parameters[i] !== original.parameters[i]) {
          this.#pushOverwrite(transformed.parameters[i], original.parameters[i]);
        }
      }
    }

    this.#collectModifiers(transformed, original);

    if (transformed.body && original.body && transformed.body !== original.body) {
      this.#collectNode(transformed.body, original.body);
    } else if (transformed.body !== original.body) {
      this.#pushOverwrite(transformed, original);
    }
  }

  #collectNode(transformed: ts.Node, original: ts.Node): void {
    if (transformed === original) {
      return;
    }
    if (transformed.kind !== original.kind || ts.getOriginalNode(transformed) !== original) {
      this.#pushOverwrite(transformed, original);
      return;
    }

    if (ts.isBlock(transformed) && ts.isBlock(original)) {
      this.#collectList(transformed.statements, original.statements, original.statements.pos);
      return;
    }

    if (
      (ts.isClassDeclaration(transformed) && ts.isClassDeclaration(original)) ||
      (ts.isClassExpression(transformed) && ts.isClassExpression(original))
    ) {
      this.#collectModifiers(transformed, original);
      this.#collectList(transformed.members, original.members, original.members.pos);
      return;
    }

    if (isFunctionLike(transformed) && isFunctionLike(original)) {
      this.#collectFunctionLike(transformed, original);
      return;
    }

    if (ts.isPropertyDeclaration(transformed) && ts.isPropertyDeclaration(original)) {
      if (transformed.initializer && original.initializer && transformed.initializer !== original.initializer) {
        this.#collectModifiers(transformed, original);
        this.#collectNode(transformed.initializer, original.initializer);
      } else if (transformed.initializer === original.initializer) {
        this.#collectModifiers(transformed, original);
      } else {
        this.#pushOverwrite(transformed, original);
      }
      return;
    }

    if (ts.isExpressionStatement(transformed) && ts.isExpressionStatement(original)) {
      this.#collectNode(transformed.expression, original.expression);
      return;
    }

    if (ts.isReturnStatement(transformed) && ts.isReturnStatement(original)) {
      if (transformed.expression && original.expression) {
        this.#collectNode(transformed.expression, original.expression);
      } else {
        this.#pushOverwrite(transformed, original);
      }
      return;
    }

    if (ts.isAwaitExpression(transformed) && ts.isAwaitExpression(original)) {
      this.#collectNode(transformed.expression, original.expression);
      return;
    }

    if (ts.isParenthesizedExpression(transformed) && ts.isParenthesizedExpression(original)) {
      this.#collectNode(transformed.expression, original.expression);
      return;
    }

    if (ts.isVariableStatement(transformed) && ts.isVariableStatement(original)) {
      this.#collectModifiers(transformed, original);
      if (transformed.declarationList !== original.declarationList) {
        this.#collectNode(transformed.declarationList, original.declarationList);
      }
      return;
    }

    if (ts.isVariableDeclarationList(transformed) && ts.isVariableDeclarationList(original)) {
      if (transformed.declarations.length === original.declarations.length) {
        for (let i = 0; i < transformed.declarations.length; i += 1) {
          if (transformed.declarations[i] !== original.declarations[i]) {
            this.#collectNode(transformed.declarations[i], original.declarations[i]);
          }
        }
      } else {
        this.#pushOverwrite(transformed, original);
      }
      return;
    }

    if (ts.isVariableDeclaration(transformed) && ts.isVariableDeclaration(original)) {
      if (transformed.initializer && original.initializer && transformed.name === original.name && transformed.type === original.type) {
        this.#collectNode(transformed.initializer, original.initializer);
      } else {
        this.#pushOverwrite(transformed, original);
      }
      return;
    }

    if (ts.isIfStatement(transformed) && ts.isIfStatement(original)) {
      if (transformed.expression !== original.expression) {
        this.#collectNode(transformed.expression, original.expression);
      }
      if (transformed.thenStatement !== original.thenStatement) {
        this.#collectNode(transformed.thenStatement, original.thenStatement);
      }
      if (transformed.elseStatement && original.elseStatement && transformed.elseStatement !== original.elseStatement) {
        this.#collectNode(transformed.elseStatement, original.elseStatement);
      } else if (transformed.elseStatement !== original.elseStatement) {
        this.#pushOverwrite(transformed, original);
      }
      return;
    }

    if (ts.isTryStatement(transformed) && ts.isTryStatement(original)) {
      if (transformed.tryBlock !== original.tryBlock) {
        this.#collectNode(transformed.tryBlock, original.tryBlock);
      }
      if (transformed.catchClause && original.catchClause && transformed.catchClause !== original.catchClause) {
        if (transformed.catchClause.block !== original.catchClause.block) {
          this.#collectNode(transformed.catchClause.block, original.catchClause.block);
        }
      } else if (transformed.catchClause !== original.catchClause) {
        this.#pushOverwrite(transformed, original);
      }
      if (transformed.finallyBlock && original.finallyBlock && transformed.finallyBlock !== original.finallyBlock) {
        this.#collectNode(transformed.finallyBlock, original.finallyBlock);
      } else if (transformed.finallyBlock !== original.finallyBlock) {
        this.#pushOverwrite(transformed, original);
      }
      return;
    }

    if (
      (ts.isForStatement(transformed) &&
        ts.isForStatement(original) &&
        transformed.initializer === original.initializer &&
        transformed.condition === original.condition &&
        transformed.incrementor === original.incrementor) ||
      (ts.isForOfStatement(transformed) &&
        ts.isForOfStatement(original) &&
        transformed.initializer === original.initializer &&
        transformed.expression === original.expression) ||
      (ts.isForInStatement(transformed) &&
        ts.isForInStatement(original) &&
        transformed.initializer === original.initializer &&
        transformed.expression === original.expression) ||
      (ts.isWhileStatement(transformed) && ts.isWhileStatement(original) && transformed.expression === original.expression) ||
      (ts.isDoStatement(transformed) && ts.isDoStatement(original) && transformed.expression === original.expression) ||
      (ts.isLabeledStatement(transformed) && ts.isLabeledStatement(original) && transformed.label === original.label)
    ) {
      this.#collectNode(transformed.statement, original.statement);
      return;
    }

    if (
      ts.isSwitchStatement(transformed) &&
      ts.isSwitchStatement(original) &&
      transformed.expression === original.expression &&
      transformed.caseBlock.clauses.length === original.caseBlock.clauses.length
    ) {
      for (let i = 0; i < transformed.caseBlock.clauses.length; i += 1) {
        const nextClause = transformed.caseBlock.clauses[i];
        const originalClause = original.caseBlock.clauses[i];
        if (nextClause !== originalClause) {
          if (nextClause.kind === originalClause.kind && nextClause.statements !== originalClause.statements) {
            this.#collectList(nextClause.statements, originalClause.statements, originalClause.statements.pos);
          } else {
            this.#pushOverwrite(nextClause, originalClause);
          }
        }
      }
      return;
    }

    if (
      ts.isCallExpression(transformed) &&
      ts.isCallExpression(original) &&
      transformed.expression === original.expression &&
      transformed.typeArguments === original.typeArguments &&
      transformed.arguments.length === original.arguments.length
    ) {
      for (let i = 0; i < transformed.arguments.length; i += 1) {
        if (transformed.arguments[i] !== original.arguments[i]) {
          this.#collectNode(transformed.arguments[i], original.arguments[i]);
        }
      }
      return;
    }

    this.#pushOverwrite(transformed, original);
  }

  #applyEdits(api: tss.API, relativeSourcePath: string): { code: string; mapJson: string } {
    const nodesToPrint: ts.Node[] = [];
    for (const edit of this.#edits) {
      switch (edit.kind) {
        case 'overwrite':
          nodesToPrint.push(edit.node);
          break;
        case 'prepend':
        case 'append-left':
        case 'append':
        case 'overwrite-nodes':
          nodesToPrint.push(...edit.nodes);
          break;
      }
    }

    const printed = nodesToPrint.length
      ? api.batch(...nodesToPrint.map(node => api.printer.printNode.gen(node, { preserveSourceNewlines: true })))
      : [];

    let printCursor = 0;
    const takeText = (nodes: readonly ts.Node[], separator = '\n'): string => {
      const parts = printed.slice(printCursor, printCursor + nodes.length);
      printCursor += nodes.length;
      return parts.join(separator);
    };

    const magic = new MagicString(this.#sourceFile.text);
    for (const edit of this.#edits) {
      switch (edit.kind) {
        case 'overwrite': {
          const text = printed[printCursor++];
          magic.overwrite(edit.start, edit.end, edit.suffix ? `${text}${edit.suffix}` : text);
          break;
        }
        case 'overwrite-nodes': {
          const text = takeText(edit.nodes, edit.separator);
          magic.overwrite(edit.start, edit.end, text);
          break;
        }
        case 'prepend': {
          const text = takeText(edit.nodes, edit.separator);
          magic.prependLeft(edit.index, `${edit.prefix ?? ''}${text}${edit.suffix ?? ''}`);
          break;
        }
        case 'append-left': {
          const text = takeText(edit.nodes, edit.separator);
          magic.appendLeft(edit.index, `${edit.prefix ?? ''}${text}${edit.suffix ?? ''}`);
          break;
        }
        case 'append': {
          const text = takeText(edit.nodes, edit.separator);
          magic.appendRight(edit.index, `${edit.prefix ?? ''}${text}${edit.suffix ?? ''}`);
          break;
        }
        case 'remove': {
          magic.remove(edit.start, edit.end);
          break;
        }
      }
    }

    return {
      code: magic.toString(),
      mapJson: magic
        .generateMap({
          hires: 'boundary',
          source: relativeSourcePath,
          includeContent: false
        })
        .toString()
    };
  }
}
