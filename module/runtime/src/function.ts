import { ManifestModuleUtil } from '@travetto/manifest';

import type { Class } from './types.ts';

export type FunctionMetadata = {
  id: string;
  import: string;
  module: string;
  modulePath: string;
};

const MetadataSymbol = Symbol();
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
 * @private
 */
export function isManagedClass(input: unknown): input is Class {
  return typeof input === 'function' && ManagedClassSymbol in input;
}

/**
 * Initialize the meta data for a function/class
 * @param input Class or function to register
 * @param [module, relativePath] File location
 * @private
 */
export function registerFunction(input: Function, [module, relativePath]: [string, string]): void {
  const modulePath = ManifestModuleUtil.withoutSourceExtension(relativePath);

  const metadata: FunctionMetadata = {
    id: input.name ? `${module}:${modulePath}#${input.name}` : `${module}:${modulePath}`,
    import: `${module}/${relativePath}`,
    module,
    modulePath
  };
  Object.defineProperty(input, MetadataSymbol, { value: metadata });
}

/**
 * Register a synthetic concrete type handle for an interface or type alias
 * @private
 */
export function defineConcrete(input: Function, name: string, source: [string, string]): void {
  Object.defineProperty(input, 'name', { value: name });
  markManagedClass(input);
  registerFunction(input, source);
}

/**
 * Read metadata
 */
export function describeFunction(input: Function): FunctionMetadata;
export function describeFunction(input?: Function): FunctionMetadata | undefined {
  const resolved: (Function & { [MetadataSymbol]?: FunctionMetadata }) | undefined = input;
  return resolved?.[MetadataSymbol];
}

/**
 * Resolve a deterministic string identifier for a class or function
 */
export function toClassId(input: Function): string {
  return describeFunction(input)?.id ?? input.name;
}

const foreignTypeRegistry = new Map<string, Function>();
export function foreignType(id: string): Function {
  return foreignTypeRegistry.getOrInsertComputed(id, () => {
    const cls = class {};
    markManagedClass(cls);
    Object.defineProperty(cls, MetadataSymbol, { value: { id, import: id, module: id, modulePath: '' } });
    return cls;
  });
}
