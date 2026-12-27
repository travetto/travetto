import { Model, type ModelType, TransientField } from '@travetto/model';
import { Registry } from '@travetto/registry';
import type { Class } from '@travetto/runtime';
import { DiscriminatorField, Required, Schema, Uuid } from '@travetto/schema';
import { assert, BeforeAll, Suite, Test } from '@travetto/test';

import type { AbstractANSI99Dialect } from '../../src/dialect.ts';
import { SQLModelSchemaUtil } from '../../src/schema.ts';
import type { TableContext } from '../../src/types.ts';

@Schema()
class ChildItem {
  name: string;
  age: number;
  active: boolean;
  createdDate: Date;
}

@Model('dialect_gap_parent')
class ParentModel {
  id: string;
  title: string;
  child: ChildItem;
}

@Schema()
@Model('dialect_gap_simple')
class SimpleModel {
  id: string;
  @Required()
  requiredField: string;
  optionalField?: string;
  @TransientField()
  transientField: string;
  @Uuid()
  uuidField?: string;
}

@Schema()
@Model('dialect_gap_uuid')
export class UuidModel {
  @Uuid()
  id: string;
  name: string;
}

@Schema()
@Model('dialect_gap_base_poly')
abstract class BasePolymorphic {
  id: string;
  @DiscriminatorField()
  type: string;
  @Required()
  sharedRequired: string;
}

@Schema()
@Model('dialect_gap_sub_a')
class SubTypeA extends BasePolymorphic {
  @Required()
  subTypeAOnlyRequired: string;
}

export function getTableContext<T extends ModelType>(modelClass: Class<T>): TableContext<T> {
  return {
    tableName: modelClass.name.toLowerCase(),
    ...SQLModelSchemaUtil.getSchemaContext(modelClass)
  };
}

@Suite()
export abstract class BaseSQLDialectSuite {
  abstract dialect: AbstractANSI99Dialect;

  @BeforeAll()
  async setup() {
    await Registry.init();
    SQLModelSchemaUtil.SCHEMA_CACHE.clear();
  }

  @Test('Verify DDL column nullability')
  async testDDLNullability() {
    const dialect = this.dialect;
    const quote = dialect.escapeIdentifier('').at(0) || '"';

    const simpleContext = getTableContext(SimpleModel);
    const simpleSQL = dialect.getCreateTableSQL(simpleContext);

    const requiredLine = simpleSQL.split('\n').find(line => line.includes(`${quote}requiredField${quote}`));
    assert.ok(requiredLine);
    assert.includes(requiredLine, 'NOT NULL');

    const optionalLine = simpleSQL.split('\n').find(line => line.includes(`${quote}optionalField${quote}`));
    if (optionalLine) {
      assert.doesNotInclude(optionalLine, 'NOT NULL');
    }

    const transientLine = simpleSQL.split('\n').find(line => line.includes(`${quote}transientField${quote}`));
    if (transientLine) {
      assert.doesNotInclude(transientLine, 'NOT NULL');
    }

    const polyContext = getTableContext(BasePolymorphic);
    const polySQL = dialect.getCreateTableSQL(polyContext);

    const sharedRequiredLine = polySQL.split('\n').find(line => line.includes(`${quote}sharedRequired${quote}`));
    assert.ok(sharedRequiredLine);
    assert.includes(sharedRequiredLine, 'NOT NULL');

    const subTypeLine = polySQL.split('\n').find(line => line.includes(`${quote}subTypeAOnlyRequired${quote}`));
    if (subTypeLine) {
      assert.doesNotInclude(subTypeLine, 'NOT NULL');
    }
  }

  @Test()
  async testFormatJsonPathEscaping() {
    const simpleJsonPath = this.dialect.formatJsonPath(['child', 'age']);
    assert.strictEqual(simpleJsonPath, 'child.age');

    const complexJsonPath = this.dialect.formatJsonPath(['child', 'first name']);
    assert.strictEqual(complexJsonPath, 'child."first name"');
  }

  @Test()
  async testPartialUpdateSetsWithoutRegex() {
    const tableContext = getTableContext(ParentModel);
    const quote = this.dialect.escapeIdentifier('').at(0) || '"';
    const placeholder = this.dialect.getPlaceholder(1);

    const { sets, values } = this.dialect.compilePartialUpdate(tableContext, { title: 'Updated Title' });
    assert.deepStrictEqual(sets, [`${quote}title${quote} = ${placeholder}`]);
    assert.deepStrictEqual(values, ['Updated Title']);
  }

  @Test('Verify UUID column generation')
  async testUuidFieldColumn() {
    const dialect = this.dialect;
    const quote = dialect.escapeIdentifier('').at(0) || '"';
    const simpleContext = getTableContext(SimpleModel);
    const simpleSQL = dialect.getCreateTableSQL(simpleContext);

    const expectedIdType = dialect.getColumnType(simpleContext.simpleFields.get('id')!);
    const idLine = simpleSQL.split('\n').find(line => line.includes(`${quote}id${quote}`));
    assert.ok(idLine);
    assert.includes(idLine, expectedIdType);

    const expectedUuidType = dialect.getColumnType(simpleContext.simpleFields.get('uuidField')!);
    const uuidLine = simpleSQL.split('\n').find(line => line.includes(`${quote}uuidField${quote}`));
    assert.ok(uuidLine);
    assert.includes(uuidLine, expectedUuidType);
  }
}
