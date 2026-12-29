import type { Class } from './types.ts';

const ManagedClassSymbol = Symbol();

/**
 * Mark a constructor/handle as a framework-managed class
 * @private
 */
export function markManagedClass(input: Function): void {
  Object.defineProperty(input, ManagedClassSymbol, { value: true });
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
export function defineConcrete(input: Function, name: string): void {
  Object.defineProperty(input, 'name', { value: name });
  markManagedClass(input);
}

const foreignTypeRegistry = new Map<string, Function>();
export function foreignType(id: string): Function {
  return foreignTypeRegistry.getOrInsertComputed(id, () => {
    const cls = class {};
    Object.defineProperty(cls, 'name', { value: id });
    markManagedClass(cls);
    return cls;
  });
}
