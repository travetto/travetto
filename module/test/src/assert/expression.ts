import { AssertUtil } from './util.ts';

export interface ParsedAssertionExpression {
  operator: string;
  actual: unknown;
  expected: unknown;
  message: string;
  actualIsLiteral: boolean;
  expectedIsLiteral: boolean;
  callText: string;
}

interface ExpressionOperand {
  value: unknown;
  isLiteral: boolean;
  display: string;
}

const MAX_LINE_LENGTH = 256;

const CALL_PATTERN = /\b(?:assert|Assert|nodeAssert)(?:\s{0,5}\.\s{0,5}ok)?\s{0,5}\(/;
const TRAILING_QUOTED_MESSAGE_PATTERN = /,\s{0,10}(?:'[^']{0,100}'|"[^"]{0,100}"|`[^`]{0,100}`)\s{0,10}$/;
const TRAILING_EXPRESSION_MESSAGE_PATTERN = /,\s{0,10}(?:[^,()]|\([^)]{0,100}\)){1,100}\s{0,10}$/;
const COMPLEX_EXPRESSION_PATTERN = /&&|\|\||\?\?|=>/;
const COMPARISON_PATTERN = /^(.{1,100}?)\s{0,10}(===|!==|==|!=|<=|>=|<|>|\binstanceof\b|\bin\b)\s{0,10}(.{1,100})$/;
const METHOD_CALL_PATTERN = /^(.{1,100}?)\.(includes|startsWith|endsWith|has)\(([^,]{1,100})\)$/;
const REGEX_TEST_PATTERN = /^(.{1,100}?)\.test\(([^,]{1,100})\)$/;
const TYPE_GUARD_PATTERN = /^([A-Z]\w{0,50})\.is\1\(([^,]{1,100})\)$/;
const STATIC_PREDICATE_PATTERN = /^[A-Z]\w{0,50}\.is([A-Z]\w{0,50})\(([^,]{1,100})\)$/;
const NUMERIC_LITERAL_PATTERN = /^-?(?:0[xbo][\da-f_]{1,64}|[\d._]{1,64}(?:e[+-]?\d{1,6})?)n?$/i;
const SIMPLE_STRING_PATTERN = /^(['"`])(.{0,100})\1$/;
const REGEX_LITERAL_PATTERN = /^\/.{1,100}\/[dgimsuvy]{0,8}$/;

const COMPARISON_OPERATORS: Record<string, { positive: string; negative: string; label: string; negativeLabel: string }> = {
  '===': { positive: 'strictly equal', negative: 'not strictly equal', label: 'strictEqual', negativeLabel: 'notStrictEqual' },
  '!==': { positive: 'not strictly equal', negative: 'strictly equal', label: 'notStrictEqual', negativeLabel: 'strictEqual' },
  '==': { positive: 'equal', negative: 'not equal', label: 'equal', negativeLabel: 'notEqual' },
  '!=': { positive: 'not equal', negative: 'equal', label: 'notEqual', negativeLabel: 'equal' },
  '<=': { positive: 'be less than or equal to', negative: 'be greater than', label: 'lessThanOrEqual', negativeLabel: 'greaterThan' },
  '>=': { positive: 'be greater than or equal to', negative: 'be less than', label: 'greaterThanOrEqual', negativeLabel: 'lessThan' },
  '<': { positive: 'be less than', negative: 'be greater than or equal to', label: 'lessThan', negativeLabel: 'greaterThanOrEqual' },
  '>': { positive: 'be greater than', negative: 'be less than or equal to', label: 'greaterThan', negativeLabel: 'lessThanOrEqual' },
  instanceof: { positive: 'be an instance of', negative: 'not be an instance of', label: 'instanceof', negativeLabel: 'notInstanceof' },
  in: { positive: 'have property', negative: 'not have property', label: 'in', negativeLabel: 'notIn' }
};

const METHOD_PHRASES: Record<string, { positive: string; negative: string; operator: string; negativeOperator: string }> = {
  includes: { positive: 'include', negative: 'not include', operator: 'includes', negativeOperator: 'doesNotInclude' },
  startsWith: { positive: 'start with', negative: 'not start with', operator: 'startsWith', negativeOperator: 'doesNotStartWith' },
  endsWith: { positive: 'end with', negative: 'not end with', operator: 'endsWith', negativeOperator: 'doesNotEndWith' },
  has: { positive: 'contain', negative: 'not contain', operator: 'has', negativeOperator: 'doesNotHave' }
};

/**
 * Lightweight single-line parser for bare `assert(expression)` and `assert.ok(expression)` calls.
 */
export class AssertExpression {
  /**
   * Parse an `assert(...)` / `assert.ok(...)` call expression at the given source position
   */
  static parseAtPosition(
    position: { import: string; line: number } | undefined,
    hasMessage?: boolean
  ): ParsedAssertionExpression | undefined {
    if (!position?.import || position.line < 1) {
      return undefined;
    }
    const lines = AssertUtil.readSourceLines(position.import);
    if (!lines) {
      return undefined;
    }
    return this.parseFromLines(lines, position.line, hasMessage);
  }

  /**
   * Extract and parse the first argument of a single-line `assert(...)` / `assert.ok(...)` call at `line`.
   */
  static parseFromLines(lines: string[], line: number, hasMessage?: boolean): ParsedAssertionExpression | undefined {
    const lineText = line > 0 ? lines.at(line - 1) : undefined;
    if (!lineText || lineText.length > MAX_LINE_LENGTH) {
      return undefined;
    }

    const match = CALL_PATTERN.exec(lineText);
    if (!match) {
      return undefined;
    }

    const callStart = match.index;
    const openParen = callStart + match[0].length - 1;
    const closeParen = lineText.lastIndexOf(')');
    if (closeParen <= openParen) {
      return undefined;
    }

    const callText = lineText.slice(callStart, closeParen + 1).trim();
    const rawArguments = lineText.slice(openParen + 1, closeParen);
    let firstArgument = rawArguments;
    if (hasMessage !== false) {
      const withoutQuoted = rawArguments.replace(TRAILING_QUOTED_MESSAGE_PATTERN, '');
      firstArgument =
        withoutQuoted !== rawArguments
          ? withoutQuoted
          : hasMessage
            ? rawArguments.replace(TRAILING_EXPRESSION_MESSAGE_PATTERN, '')
            : rawArguments;
    }
    firstArgument = firstArgument.trim();
    if (!firstArgument) {
      return undefined;
    }

    return {
      ...this.#parseExpression(firstArgument, false),
      callText
    };
  }

  static #parseOperand(raw: string): ExpressionOperand {
    const text = raw.trim();

    if (text === 'true' || text === 'false') {
      return { value: text === 'true', isLiteral: true, display: text };
    }
    if (text === 'null') {
      return { value: null, isLiteral: true, display: 'null' };
    }
    if (text === 'undefined') {
      return { value: undefined, isLiteral: true, display: 'undefined' };
    }
    if (text === 'NaN') {
      return { value: Number.NaN, isLiteral: true, display: 'NaN' };
    }
    if (text === 'Infinity' || text === '-Infinity') {
      return { value: text === 'Infinity' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY, isLiteral: true, display: text };
    }
    if (NUMERIC_LITERAL_PATTERN.test(text)) {
      const cleaned = text.replace(/_/g, '');
      const negative = cleaned.startsWith('-');
      const unsigned = negative ? cleaned.slice(1) : cleaned;
      if (unsigned) {
        if (unsigned.endsWith('n')) {
          try {
            const parsed = BigInt(unsigned.slice(0, -1));
            return { value: negative ? -parsed : parsed, isLiteral: true, display: text };
          } catch {
            // Fall through to non-literal
          }
        } else {
          const parsed = +unsigned;
          if (!Number.isNaN(parsed)) {
            return { value: negative ? -parsed : parsed, isLiteral: true, display: text };
          }
        }
      }
    }
    const stringMatch = SIMPLE_STRING_PATTERN.exec(text);
    if (stringMatch) {
      return { value: stringMatch[2], isLiteral: true, display: text };
    }
    if (REGEX_LITERAL_PATTERN.test(text)) {
      return { value: text, isLiteral: true, display: text };
    }

    return { value: text, isLiteral: false, display: text };
  }

  static #parseExpression(raw: string, negated: boolean): Omit<ParsedAssertionExpression, 'callText'> {
    let expression = raw.trim();

    // Unwrap a single pair of outer parentheses
    if (expression.startsWith('(') && expression.endsWith(')')) {
      expression = expression.slice(1, -1).trim();
    }

    // Handle leading logical negation when not part of a compound logical/callback expression
    if (!COMPLEX_EXPRESSION_PATTERN.test(expression) && expression.startsWith('!') && !expression.startsWith('!=')) {
      return this.#parseExpression(expression.slice(1), !negated);
    }

    if (!COMPLEX_EXPRESSION_PATTERN.test(expression)) {
      const typeGuardMatch = TYPE_GUARD_PATTERN.exec(expression);
      if (typeGuardMatch) {
        const typeName = typeGuardMatch[1];
        const subject = this.#parseOperand(typeGuardMatch[2]);
        const info = COMPARISON_OPERATORS.instanceof;
        return {
          operator: negated ? info.negativeLabel : info.label,
          actual: subject.value,
          expected: typeName,
          actualIsLiteral: subject.isLiteral,
          expectedIsLiteral: true,
          message: `${subject.display} should ${negated ? info.negative : info.positive} ${typeName}`
        };
      }

      const predicateMatch = STATIC_PREDICATE_PATTERN.exec(expression);
      if (predicateMatch) {
        const predicateName = predicateMatch[1];
        const words =
          predicateName === 'NaN'
            ? 'NaN'
            : predicateName
                .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
                .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
                .toLowerCase();
        const subject = this.#parseOperand(predicateMatch[2]);
        return {
          operator: negated ? 'notOk' : 'ok',
          actual: subject.value,
          expected: !negated,
          actualIsLiteral: subject.isLiteral,
          expectedIsLiteral: true,
          message: `${subject.display} should ${negated ? 'not be' : 'be'} ${words}`
        };
      }

      const regexMatch = REGEX_TEST_PATTERN.exec(expression);
      if (regexMatch) {
        const pattern = this.#parseOperand(regexMatch[1]);
        const subject = this.#parseOperand(regexMatch[2]);
        return {
          operator: negated ? 'doesNotMatch' : 'match',
          actual: subject.value,
          expected: pattern.value,
          actualIsLiteral: subject.isLiteral,
          expectedIsLiteral: pattern.isLiteral,
          message: `${subject.display} ${negated ? 'should not match' : 'should match'} ${pattern.display}`
        };
      }

      const methodMatch = METHOD_CALL_PATTERN.exec(expression);
      if (methodMatch) {
        const phrase = METHOD_PHRASES[methodMatch[2]];
        const target = this.#parseOperand(methodMatch[1]);
        const argument = this.#parseOperand(methodMatch[3]);
        return {
          operator: negated ? phrase.negativeOperator : phrase.operator,
          actual: target.value,
          expected: argument.value,
          actualIsLiteral: target.isLiteral,
          expectedIsLiteral: argument.isLiteral,
          message: `${target.display} should ${negated ? phrase.negative : phrase.positive} ${argument.display}`
        };
      }

      const comparisonMatch = COMPARISON_PATTERN.exec(expression);
      if (comparisonMatch) {
        const left = this.#parseOperand(comparisonMatch[1]);
        const operator = comparisonMatch[2];
        const right = this.#parseOperand(comparisonMatch[3]);
        const info = COMPARISON_OPERATORS[operator];

        if (operator === 'in') {
          return {
            operator: negated ? info.negativeLabel : info.label,
            actual: right.value,
            expected: left.value,
            actualIsLiteral: right.isLiteral,
            expectedIsLiteral: left.isLiteral,
            message: `${right.display} should ${negated ? info.negative : info.positive} ${left.display}`
          };
        }

        return {
          operator: negated ? info.negativeLabel : info.label,
          actual: left.value,
          expected: right.value,
          actualIsLiteral: left.isLiteral,
          expectedIsLiteral: operator === 'instanceof' || right.isLiteral,
          message: `${left.display} should ${negated ? info.negative : info.positive} ${right.display}`
        };
      }
    }

    const operand = this.#parseOperand(expression);
    return {
      operator: negated ? 'notOk' : 'ok',
      actual: operand.value,
      expected: !negated,
      actualIsLiteral: operand.isLiteral,
      expectedIsLiteral: true,
      message: `${operand.display} should be ${negated ? 'falsy' : 'truthy'}`
    };
  }
}
