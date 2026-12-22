import assert from 'node:assert';

import { Registry } from '@travetto/registry';
import { SchemaRegistryIndex } from '@travetto/schema';
import { BeforeAll, Suite, Test } from '@travetto/test';

import { Address } from './models/address.ts';
import { Count, Person, SuperAddress } from './models/binding.ts';

class UnregisteredClass {
  name: string;
}

@Suite('Schema Registry Index')
class SchemaRegistryIndexTests {
  @BeforeAll()
  async initializeRegistry() {
    await Registry.init();
  }

  @Test('Verify root-level field config resolution')
  testRootField() {
    const nameConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'name');
    assert.notStrictEqual(nameConfiguration, undefined);
    assert.strictEqual(nameConfiguration.type, String);

    const ageConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'age');
    assert.notStrictEqual(ageConfiguration, undefined);
    assert.strictEqual(ageConfiguration.type, Number);

    const dateOfBirthConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'dob');
    assert.notStrictEqual(dateOfBirthConfiguration, undefined);
    assert.strictEqual(dateOfBirthConfiguration.type, Date);
  }

  @Test('Verify nested dotted field config resolution')
  testNestedField() {
    const streetConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street1');
    assert.notStrictEqual(streetConfiguration, undefined);
    assert.strictEqual(streetConfiguration.type, String);
    assert.strictEqual(streetConfiguration.required?.active, true);

    const street2Configuration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street2');
    assert.notStrictEqual(street2Configuration, undefined);
    assert.strictEqual(street2Configuration.type, String);
  }

  @Test('Verify array of segments field config resolution')
  testSegmentArrayField() {
    const streetConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, ['address', 'street1']);
    assert.notStrictEqual(streetConfiguration, undefined);
    assert.strictEqual(streetConfiguration.type, String);
  }

  @Test('Verify nested field within array of sub-schemas')
  testArraySubSchemaField() {
    const countListConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'counts');
    assert.notStrictEqual(countListConfiguration, undefined);
    assert.strictEqual(countListConfiguration.type, Count);
    assert.strictEqual(countListConfiguration.array, true);

    const countValueConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'counts.value');
    assert.notStrictEqual(countValueConfiguration, undefined);
    assert.strictEqual(countValueConfiguration.type, Number);
  }

  @Test('Verify inherited field resolution in subclasses')
  testInheritedField() {
    const unitConfiguration = SchemaRegistryIndex.getNestedFieldConfig(SuperAddress, 'unit');
    assert.notStrictEqual(unitConfiguration, undefined);
    assert.strictEqual(unitConfiguration.type, String);

    const inheritedStreetConfiguration = SchemaRegistryIndex.getNestedFieldConfig(SuperAddress, 'street1');
    assert.notStrictEqual(inheritedStreetConfiguration, undefined);
    assert.strictEqual(inheritedStreetConfiguration.type, String);
  }

  @Test('Verify caching returns identical reference')
  testCaching() {
    const firstCall = SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street1');
    const secondCall = SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street1');
    const thirdCallViaArray = SchemaRegistryIndex.getNestedFieldConfig(Person, ['address', 'street1']);

    assert.notStrictEqual(firstCall, undefined);
    assert.strictEqual(firstCall, secondCall);
    assert.strictEqual(firstCall, thirdCallViaArray);
  }

  @Test('Verify non-existent fields return undefined')
  testNonExistentField() {
    assert.strictEqual(SchemaRegistryIndex.getNestedFieldConfig(Person, 'nonExistent'), undefined);
    assert.strictEqual(SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.nonExistent'), undefined);
    assert.strictEqual(SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street1.invalidChild'), undefined);
    assert.strictEqual(SchemaRegistryIndex.getNestedFieldConfig(Address, 'nonExistent'), undefined);
  }

  @Test('Verify unregistered class returns undefined')
  testUnregisteredClass() {
    assert.strictEqual(SchemaRegistryIndex.getNestedFieldConfig(UnregisteredClass, 'name'), undefined);
  }
}
