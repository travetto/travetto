import assert from 'node:assert/strict';

import { Model, type ModelType } from '@travetto/model';
import type { TableContext } from '@travetto/model-sql';
import { SQLModelSchemaUtil } from '@travetto/model-sql';
import type { Class } from '@travetto/runtime';
import { Schema } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

import { BaseSQLDialectSuite, UuidModel } from '@travetto/model-sql/support/test/dialect.ts';

import { MysqlDialect } from '../src/dialect.ts';

/* cspell:words parentmodel */

@Schema()
class ChildItem {
  name: string;
  age: number;
}

@Model('mysql_gap_parent')
class ParentModel {
  id: string;
  title: string;
  child: ChildItem;
}

function getTableContext<T extends ModelType>(modelClass: Class<T>): TableContext<T> {
  return {
    tableName: modelClass.name.toLowerCase(),
    ...SQLModelSchemaUtil.getSchemaContext(modelClass)
  };
}

@Suite()
export class MysqlDialectSuite extends BaseSQLDialectSuite {
  dialect = new MysqlDialect();

  @Test()
  async testMysqlPathResolution() {
    const tableContext = getTableContext(ParentModel);
    const mysqlAgeResolved = this.dialect.resolvePath(tableContext, ['child', 'age'], 'read');
    assert.strictEqual(mysqlAgeResolved.sqlPath, "CAST(`child`->>'$.age' AS DECIMAL)");

    const mysqlNameResolved = this.dialect.resolvePath(tableContext, ['child', 'name'], 'read');
    assert.strictEqual(mysqlNameResolved.sqlPath, "(CAST(`child`->>'$.name' AS CHAR(255)) COLLATE utf8mb4_bin)");
  }

  @Test()
  async testMysqlCreateIndex() {
    const tableContext = getTableContext(ParentModel);
    const mysqlCreateIndexSql = this.dialect.getCreateIndexSQL(tableContext, {
      type: 'query',
      name: 'child_age',
      class: ParentModel,
      fields: [{ child: { age: 1 } }]
    });
    assert.includes(mysqlCreateIndexSql, "(CAST(`child`->>'$.age' AS DECIMAL))");
  }

  @Test()
  async testMysqlExistingIndexesParsing() {
    const existingIndexRecords = [
      {
        name: 'idx_parentmodel_child_age',
        tableName: 'parentmodel',
        nonUnique: 1,
        indexColumns: "(CAST(`child`->>'$.age' AS DECIMAL))"
      }
    ];

    const parsedIndexes = this.dialect.parseExistingIndexes(existingIndexRecords);
    assert.strictEqual(parsedIndexes.size, 1);
    assert.includes(parsedIndexes, 'idx_parentmodel_child_age');

    const indexDefinition = parsedIndexes.get('idx_parentmodel_child_age')!;
    assert.includes(indexDefinition, 'CREATE INDEX `idx_parentmodel_child_age` ON `parentmodel`');
    assert.includes(indexDefinition, "(CAST(`child`->>'$.age' AS DECIMAL))");

    const normalizedDefinition = this.dialect.normalizeIndexDefinition(indexDefinition);
    assert.greaterThan(normalizedDefinition.length, 0);
  }

  @Test()
  async testMysqlAlterColumnType() {
    const tableContext = getTableContext(ParentModel);
    const alterColumnSql = this.dialect.getAlterColumnTypeSQL(tableContext, 'title', 'VARCHAR(255)', 'INT');
    assert.strictEqual(alterColumnSql, 'ALTER TABLE `parentmodel` MODIFY COLUMN `title` VARCHAR(255);');

    const noopAlterColumnSql = this.dialect.getAlterColumnTypeSQL(tableContext, 'title', 'VARCHAR(255)', 'VARCHAR(255)');
    assert.strictEqual(noopAlterColumnSql, undefined);
  }

  @Test()
  async testMysqlDropTables() {
    const tableContext = getTableContext(ParentModel);
    const singleTableSQL = this.dialect.getDropTablesSQL([tableContext]);
    assert.strictEqual(singleTableSQL, 'DROP TABLE IF EXISTS `parentmodel`;');

    const otherTableContext = { ...tableContext, tableName: 'other_model' };
    const multipleTablesSQL = this.dialect.getDropTablesSQL([tableContext, otherTableContext]);
    assert.strictEqual(multipleTablesSQL, 'DROP TABLE IF EXISTS `parentmodel`, `other_model`;');

    const dedupedSQL = this.dialect.getDropTablesSQL([tableContext, tableContext, otherTableContext]);
    assert.strictEqual(dedupedSQL, 'DROP TABLE IF EXISTS `parentmodel`, `other_model`;');

    const emptySQL = this.dialect.getDropTablesSQL([]);
    assert.strictEqual(emptySQL, '');
  }

  @Test('Verify MySQL UUID column generation')
  async testMysqlUuidColumn() {
    const tableContext = getTableContext(UuidModel);
    const createTableSql = this.dialect.getCreateTableSQL(tableContext);
    assert.includes(createTableSql, '`id` CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY');
  }
}
