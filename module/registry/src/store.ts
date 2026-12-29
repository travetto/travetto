import { type Class, castTo, getParentClass, RuntimeError, toClassId } from '@travetto/runtime';

import type { RegistrationMethods, RegistryAdapter, RegistrySimpleStore } from './types.ts';

/**
 * Base registry index implementation
 */
export class RegistryIndexStore<A extends RegistryAdapter<{}> = RegistryAdapter<{}>> implements RegistrySimpleStore {
  // Core data
  #adapters = new Map<Class, A>();
  #adapterCls: new (cls: Class) => A;
  #finalized = new Map<Class, boolean>();
  #pending = new Set<Class>();

  constructor(adapterCls: new (cls: Class) => A) {
    this.#adapterCls = adapterCls;
  }

  getClasses(): Class[] {
    return Array.from(this.#adapters.keys());
  }

  finalize(cls: Class, parentConfig?: ReturnType<A['get']>): void {
    if (!parentConfig) {
      const parentClass = getParentClass(cls);
      parentConfig = castTo(parentClass && this.has(parentClass) ? this.get(parentClass).get() : undefined);
    }
    this.adapter(cls).finalize?.(parentConfig);
    this.#finalized.set(cls, true);
  }

  flushPending(): Class[] {
    const classes = [...this.#pending];
    this.#pending.clear();
    return classes;
  }

  has(cls: Class): boolean {
    return this.#adapters.has(cls);
  }

  adapter(cls: Class): A {
    if (!this.#adapters.has(cls)!) {
      const adapter = new this.#adapterCls(cls);
      this.#adapters.set(cls, adapter);
      this.#pending.add(cls);
    }

    return castTo(this.#adapters.get(cls));
  }

  getForRegister(cls: Class, allowFinalized = false): A {
    if (this.#finalized.get(cls) && !allowFinalized) {
      throw new RuntimeError(`Class ${toClassId(cls)} is already finalized`);
    }
    return this.adapter(cls);
  }

  get(cls: Class): Omit<A, RegistrationMethods> {
    if (!this.has(cls)) {
      throw new RuntimeError(`Class ${toClassId(cls)} is not registered for ${toClassId(this.#adapterCls)}`);
    }
    return this.adapter(cls);
  }

  getOptional(cls: Class): Omit<A, RegistrationMethods> | undefined {
    if (!this.has(cls)) {
      return undefined;
    }
    return this.adapter(cls);
  }

  finalized(cls: Class): boolean {
    return this.#finalized.has(cls);
  }
}
