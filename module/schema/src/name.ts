import type { Class } from '@travetto/runtime';

import type { SchemaClassConfig } from './service/types.ts';

const ID_REGEX = /(\d{1,100})Δ$/;

/**
 * Name resolver, specifically for synthetic types
 */
export class SchemaNameResolver {
  #schemaClassToName = new Map<Class, string>();
  #digits: number;

  constructor(digits = 5) {
    this.#digits = digits;
  }

  getName(schema: SchemaClassConfig): string {
    const cls = schema.class;
    if (ID_REGEX.test(cls.name)) {
      if (!this.#schemaClassToName.has(cls)) {
        const name = cls.name.replace(ID_REGEX, (_, uniqueId) => uniqueId.slice(-this.#digits));
        this.#schemaClassToName.set(cls, name);
      }
      return this.#schemaClassToName.get(cls)!;
    } else {
      return cls.name;
    }
  }
}
