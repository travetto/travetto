import assert from 'node:assert/strict';

import { faker } from '@faker-js/faker';

import { Registry } from '@travetto/registry';
import { CommonRegex, Field, Max, Min, Precision, Schema, Uuid } from '@travetto/schema';
import { SchemaFaker } from '@travetto/schema-faker';
import { BeforeAll, Suite, Test } from '@travetto/test';

@Schema()
class Tag {
  id: string;
  name: string;
  createdDate: Date;
}

@Schema()
class Address {
  street1: string;
  street2?: string;
  city: string;
  state: string;
  country: string;
}

@Schema()
class User {
  fName: string;
  lName: string;
  email: string;
  phone: string;
  dob?: Date;

  tags: Tag[];

  address: Address;
}

@Schema()
class UserScore {
  grade: string;

  @Precision(3, 2)
  @Max(100)
  @Min(-10)
  score: number;
}

@Schema()
class CustomGeneratorClass {
  @Field({ generator: () => 'custom-mocked-value' })
  customField: string;
}

@Schema()
class UuidClass {
  @Uuid()
  uuidField: string;
}

@Schema()
class LastNameClass {
  lName: string;
}

@Suite()
class DataGenerationSuite {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  verifyValueGen() {
    const user = SchemaFaker.generate(User);

    assert.ok(user);

    assert.instanceOf(user, User);

    assert.ok(user.address);

    assert.instanceOf(user.address, Address);
  }

  @Test()
  verifyNumberGen() {
    const user = SchemaFaker.generate(UserScore);
    assert.greaterThanOrEqual(user.score, -10);
    assert.lessThanOrEqual(user.score, 100);
    const scoreText = `${user.score}`;
    assert(!scoreText.includes('.') || scoreText.split('.')[1].length < 3);
  }

  @Test('Verify field custom generator')
  verifyCustomGenerator() {
    const instance = SchemaFaker.generate(CustomGeneratorClass);
    assert.strictEqual(instance.customField, 'custom-mocked-value');
  }

  @Test('Verify UUID generator')
  verifyUuidGenerator() {
    const instance = SchemaFaker.generate(UuidClass);
    assert.typeOf(instance.uuidField, 'string');
    assert.hasLength(instance.uuidField, 32);
    assert.match(instance.uuidField, CommonRegex.uuid);
  }

  @Test('Verify lastName matches lastName generator instead of firstName')
  verifyLastNameGenerator() {
    faker.seed(42);
    const expectedFirst = faker.person.firstName();
    faker.seed(42);
    const expectedLast = faker.person.lastName();
    assert.notStrictEqual(expectedFirst, expectedLast);

    faker.seed(42);
    const instance = SchemaFaker.generate(LastNameClass);
    assert.strictEqual(instance.lName, expectedLast);
  }
}
