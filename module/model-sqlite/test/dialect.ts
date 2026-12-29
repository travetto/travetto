import assert from 'node:assert/strict';

import { Model, type ModelType } from '@travetto/model';
import type { TableContext } from '@travetto/model-sql';
import { SQLModelSchemaUtil } from '@travetto/model-sql';
import type { Class } from '@travetto/runtime';
import { Schema } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

import { BaseSQLDialectSuite, UuidModel } from '@travetto/model-sql/support/test/dialect.ts';

import { SqliteDialect } from '../src/dialect.ts';

@Schema()
class ChildItem {
  name: string;
}

@Model('sqlite_gap_parent')
class ParentModel {
  id: string;
  child: ChildItem;
}

function getTableContext<T extends ModelType>(modelClass: Class<T>): TableContext<T> {
  return {
    tableName: modelClass.name.toLowerCase(),
    ...SQLModelSchemaUtil.getSchemaContext(modelClass)
  };
}

@Suite()
export class SqliteDialectSuite extends BaseSQLDialectSuite {
  dialect = new SqliteDialect();

  @Test()
  async testSqliteArraySubObjectPatch() {
    const tableContext = getTableContext(ParentModel);
    const resolvedContext = this.dialect.resolvePath(tableContext, ['child', 'name'], 'read');
    const { sql } = this.dialect.compileArrayEquals(resolvedContext, '$$1', { name: 'bob' });

    assert(sql.includes('json_patch('));
    assert(sql.includes('= elem.value'));
  }

  @Test()
  async testSqliteDropTables() {
    const tableContext = getTableContext(ParentModel);
    const singleTableSQL = this.dialect.getDropTableSQL(tableContext);
    assert.strictEqual(singleTableSQL, 'DROP TABLE IF EXISTS "parentmodel";');

    const otherTableContext = { ...tableContext, tableName: 'other_model' };
    const multipleTablesSQL = this.dialect.getDropTablesSQL([tableContext, otherTableContext]);
    assert.strictEqual(multipleTablesSQL, '-- exec\nDROP TABLE IF EXISTS "parentmodel";\nDROP TABLE IF EXISTS "other_model";');

    const dedupedSQL = this.dialect.getDropTablesSQL([tableContext, tableContext, otherTableContext]);
    assert.strictEqual(dedupedSQL, '-- exec\nDROP TABLE IF EXISTS "parentmodel";\nDROP TABLE IF EXISTS "other_model";');

    const emptySQL = this.dialect.getDropTablesSQL([]);
    assert.strictEqual(emptySQL, '');
  }

  @Test('Verify SQLite UUID column generation')
  async testSqliteUuidColumn() {
    const tableContext = getTableContext(UuidModel);
    const createTableSql = this.dialect.getCreateTableSQL(tableContext);
    assert(createTableSql.includes('"id" TEXT PRIMARY KEY'));
  }
}
