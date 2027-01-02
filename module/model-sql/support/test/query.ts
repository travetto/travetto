import assert from 'node:assert/strict';

import { Model, type ModelType } from '@travetto/model';
import { type Class, Registry } from '@travetto/runtime';
import { Schema, type SchemaFieldConfig } from '@travetto/schema';
import { BeforeAll, Suite, Test } from '@travetto/test';

import { AbstractANSI99Dialect } from '../../src/dialect.ts';
import { SQLModelSchemaUtil } from '../../src/schema.ts';
import type { ResolvedPathContext, TableContext } from '../../src/types.ts';

@Model()
class User {
  id: string;
  name: string;
}

@Schema()
class Nested {
  value: string;
}

@Model()
class WhereType {
  id: string;
  name: string;
  age: number;
  nestedList: Nested[];
  nestedObj: Nested;
}

// @ts-expect-error
class MockDialect extends AbstractANSI99Dialect {
  complexColumnType = 'TEXT';

  getComplexColumnType(field: SchemaFieldConfig): string {
    return 'TEXT';
  }

  getColumnType() {
    return 'TEXT';
  }

  getCreateTextSearchIndexSQLs() {
    return [];
  }

  compileTextWhereClause() {
    return { sql: '', parameters: {} };
  }

  compileTextScoreSort() {
    return '';
  }

  compileJsonIndexPath(columnName: string, jsonPath: string[]): string {
    return `${columnName}->'${jsonPath.join("->'")}'`;
  }

  override getPlaceholder(index: number) {
    return `$$${index}`;
  }

  compileArrayAll(context: ResolvedPathContext, identifier: string, value: unknown[]) {
    return { sql: `${context.sqlPath} ALL ${identifier}`, formatted: value };
  }

  compileArrayEquals(context: ResolvedPathContext, identifier: string, values: unknown) {
    return { sql: `${context.sqlPath} EQUALS ${identifier}`, formatted: values };
  }

  compileArrayAny(context: ResolvedPathContext, identifier: string, values: unknown[]) {
    return { sql: `${context.sqlPath} ANY ${identifier}`, formatted: values };
  }

  compileArrayExists(context: ResolvedPathContext, identifier?: string) {
    return { sql: `${context.sqlPath} IS NOT NULL`, formatted: undefined };
  }

  compileArrayRegex(context: ResolvedPathContext, identifier: string, value: RegExp | string) {
    return { sql: `${context.sqlPath} REGEX ${identifier}`, formatted: value };
  }

  getRegexOperator(caseInsensitive: boolean) {
    return caseInsensitive ? '~*' : '~';
  }

  formatRegex(source: string) {
    return source;
  }

  castColumn(sqlPath: string, type: unknown) {
    if (type === Number) {
      return `CAST(${sqlPath} AS NUMERIC)`;
    }
    return sqlPath;
  }

  async getTableExists(): Promise<boolean> {
    return true;
  }

  async getExistingColumns(): Promise<Map<string, string>> {
    return new Map();
  }

  async getExistingIndexes(): Promise<Map<string, string>> {
    return new Map();
  }

  async dropIndex(): Promise<void> {}

  isTableNotFoundError(error: unknown): boolean {
    return false;
  }
}

const mockDialect = new MockDialect();

function getMockContext<T extends ModelType>(modelClass: Class<T>): TableContext<T> {
  return {
    tableName: modelClass.name.toLowerCase(),
    ...SQLModelSchemaUtil.getSchemaContext(modelClass)
  };
}

@Suite()
export class SQLQueryCompilerTest {
  @BeforeAll()
  async setup() {
    await Registry.init();
  }

  @Test()
  async testCompileSimple() {
    const context = getMockContext(User);
    const { whereSQL, parameters } = mockDialect.compileWhere(context, { name: 'john' });
    assert.strictEqual(whereSQL, '"name" = $$1');
    assert.deepStrictEqual(parameters, ['john']);
  }

  @Test()
  async testCompileOperators() {
    const context = getMockContext(WhereType);
    const { whereSQL, parameters } = mockDialect.compileWhere(context, {
      age: { $gt: 18, $lte: 100 }
    });
    assert.strictEqual(whereSQL, '("age" > $$1 AND "age" <= $$2)');
    assert.deepStrictEqual(parameters, [18, 100]);
  }

  @Test()
  async testCompileNested() {
    const context = getMockContext(WhereType);
    const { whereSQL, parameters } = mockDialect.compileWhere(context, {
      nestedObj: { value: 'test' }
    });
    assert.strictEqual(whereSQL, '"nestedObj"->\'value\' = $$1');
    assert.deepStrictEqual(parameters, ['test']);
  }

  @Test()
  testSavepointStatements() {
    assert.strictEqual(mockDialect.getBeginNestedSQL('sp_1'), 'SAVEPOINT "sp_1";');
    assert.strictEqual(mockDialect.getCommitNestedSQL('sp_1'), 'RELEASE SAVEPOINT "sp_1";');
    assert.strictEqual(mockDialect.getRollbackNestedSQL('sp_1'), 'ROLLBACK TO "sp_1";');
    assert.throws(() => mockDialect.getBeginNestedSQL('sp; DROP TABLE users; --'), /Invalid savepoint identifier/);
  }
}
