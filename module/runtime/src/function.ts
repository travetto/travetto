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

/**
 * Register a synthetic concrete type handle for an interface or type alias
 * @private
 */
export function defineConcrete(input: Function, name: string): typeof input {
  return markManagedClass(Object.defineProperty(input, 'name', { value: name }));
}

const foreignTypeRegistry = new Map<string, Function>();
export function foreignType(id: string): Function {
  return foreignTypeRegistry.getOrInsertComputed(id, () => defineConcrete(class {}, id));
}
