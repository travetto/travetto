import assert from 'node:assert/strict';

import { Registry } from '@travetto/registry';
import { Discriminated, Schema } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

@Schema()
@Discriminated('flavor')
abstract class CustomBase {
  flavor: string;
  beans: number;
}

@Schema()
class Vanilla extends CustomBase {
  beans = 0;
}

@Schema()
class Chocolate extends CustomBase {
  beans = 10;
}

@Schema()
class ExtraChocolate extends Chocolate {
  beans = 10;
}

@Suite()
class CustomSubtypeSuite {
  @Test()
  async simpleTest() {
    await Registry.init();

    assert.ok(true);

    assert.strictEqual(
      Vanilla.from({
        beans: 20
      }).flavor,
      'vanilla'
    );

    assert.strictEqual(
      Chocolate.from({
        beans: 20
      }).flavor,
      'chocolate'
    );

    assert.strictEqual(
      ExtraChocolate.from({
        beans: 20
      }).flavor,
      'extra_chocolate'
    );

    assert.throws(() => {
      Vanilla.from(
        Chocolate.from({
          beans: 20
        })
      );
    });

    assert.ok(
      CustomBase.from({
        flavor: 'extra_chocolate',
        beans: 20
      }) instanceof ExtraChocolate
    );

    assert.ok(
      CustomBase.from({
        flavor: 'chocolate',
        beans: 20
      }) instanceof Chocolate
    );

    assert.ok(
      Chocolate.from({
        flavor: 'chocolate',
        beans: 20
      }) instanceof Chocolate
    );

    assert.ok(
      Chocolate.from({
        flavor: 'extra_chocolate',
        beans: 20
      }) instanceof ExtraChocolate
    );
  }
}
