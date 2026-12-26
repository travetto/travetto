import { Registry } from '@travetto/registry';
import { SchemaRegistryIndex } from '@travetto/schema';
import { assert, BeforeAll, Suite, Test } from '@travetto/test';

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
    assert.exists(nameConfiguration);
    assert.strictEqual(nameConfiguration.type, String);

    const ageConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'age');
    assert.exists(ageConfiguration);
    assert.strictEqual(ageConfiguration.type, Number);

    const dateOfBirthConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'dob');
    assert.exists(dateOfBirthConfiguration);
    assert.strictEqual(dateOfBirthConfiguration.type, Date);
  }

  @Test('Verify nested dotted field config resolution')
  testNestedField() {
    const streetConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street1');
    assert.exists(streetConfiguration);
    assert.strictEqual(streetConfiguration.type, String);
    assert.strictEqual(streetConfiguration.required?.active, true);

    const street2Configuration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street2');
    assert.exists(street2Configuration);
    assert.strictEqual(street2Configuration.type, String);
  }

  @Test('Verify array of segments field config resolution')
  testSegmentArrayField() {
    const streetConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, ['address', 'street1']);
    assert.exists(streetConfiguration);
    assert.strictEqual(streetConfiguration.type, String);
  }

  @Test('Verify nested field within array of sub-schemas')
  testArraySubSchemaField() {
    const countListConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'counts');
    assert.exists(countListConfiguration);
    assert.strictEqual(countListConfiguration.type, Count);
    assert.strictEqual(countListConfiguration.array, true);

    const countValueConfiguration = SchemaRegistryIndex.getNestedFieldConfig(Person, 'counts.value');
    assert.exists(countValueConfiguration);
    assert.strictEqual(countValueConfiguration.type, Number);
  }

  @Test('Verify inherited field resolution in subclasses')
  testInheritedField() {
    const unitConfiguration = SchemaRegistryIndex.getNestedFieldConfig(SuperAddress, 'unit');
    assert.exists(unitConfiguration);
    assert.strictEqual(unitConfiguration.type, String);

    const inheritedStreetConfiguration = SchemaRegistryIndex.getNestedFieldConfig(SuperAddress, 'street1');
    assert.exists(inheritedStreetConfiguration);
    assert.strictEqual(inheritedStreetConfiguration.type, String);
  }

  @Test('Verify caching returns identical reference')
  testCaching() {
    const firstCall = SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street1');
    const secondCall = SchemaRegistryIndex.getNestedFieldConfig(Person, 'address.street1');
    const thirdCallViaArray = SchemaRegistryIndex.getNestedFieldConfig(Person, ['address', 'street1']);

    assert.exists(firstCall);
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
