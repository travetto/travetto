import type { Class } from './types.ts';

const ManagedClassSymbol = Symbol();

/**
 * Mark a constructor/handle as a framework-managed class
 * @private
 */
export function markManagedClass(input: Function): typeof input {
  return Object.defineProperty(input, ManagedClassSymbol, { value: true });
}

/**
 * Check if a value is a framework-managed class
 */
export function isManagedClass(input: unknown): input is Class {
  return typeof input === 'function' && ManagedClassSymbol in input;
}

const foreignTypeRegistry = new Map<string, Function>();

/**
 * Resolve or create a singleton concrete type handle for a foreign or `@concrete` type
 * @private
 */
export function foreignType(id: string): Function {
  return foreignTypeRegistry.getOrInsertComputed(id, () => {
    const name = id.split(/[#+]/).at(-1) || id;
    return markManagedClass(Object.defineProperty(class {}, 'name', { value: name }));
  });
}
