import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { parse } from 'node:path';
import type { Writable } from 'node:stream';

import type debug from 'debug';

import { DependencyRegistryIndex, Inject, Injectable, InjectableFactory } from '@travetto/di';
import { castTo, Registry } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

class Item {
  follow: number;
}

type ParsedPathType = ReturnType<typeof parse>;

class Source {
  @InjectableFactory()
  static opts(): ParsedPathType {
    return { root: '/', dir: '/a', base: 'b.ts', ext: '.ts', name: 'b' };
  }

  @InjectableFactory()
  static extends(): debug.Debug {
    return castTo({});
  }

  @InjectableFactory()
  static async factory0(opts: ParsedPathType): Promise<Item> {
    const item = new Item();
    item.follow = opts.base.length;
    return item;
  }

  @InjectableFactory()
  static factory(): EventEmitter {
    return new EventEmitter();
  }

  @InjectableFactory(Symbol.for('custom-1'))
  static writable(): Writable {
    return castTo({ writable: false });
  }

  @InjectableFactory(Symbol.for('custom-2'))
  static async writableAlt(): Promise<Writable> {
    return castTo({ writable: true });
  }
}

@Injectable()
class Child {
  @Inject()
  db: EventEmitter;

  @Inject()
  item: Item;

  @Inject(Symbol.for('custom-1'))
  stream: Writable;

  @Inject(Symbol.for('custom-2'))
  stream2: Writable;

  @Inject()
  ctx: debug.Debug;
}

@Suite()
class ForeignTest {
  @Test()
  async testSetter() {
    await Registry.init();
    const inst = await DependencyRegistryIndex.getInstance(Child);
    assert(inst.db);
    assert(inst.stream);
    assert(inst.item);
    assert(inst.item.follow);
    assert.strictEqual(inst.item.follow, 4);
    assert(inst.ctx);
    assert.strictEqual(inst.stream.writable, false);
    assert.strictEqual(inst.stream2.writable, true);
  }
}
