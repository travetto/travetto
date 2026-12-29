import { ManifestModuleUtil } from '@travetto/manifest';

export type FunctionMetadata = {
  id: string;
  import: string;
  module: string;
  modulePath: string;
  abstract?: boolean;
};

const MetadataSymbol = Symbol();

const pending = new Set<Function>([]);

/**
 * Initialize the meta data for a function/class
 * @param input Class or function to register
 * @param [module, relativePath] File location
 * @param abstract Is the class abstract
 * @private
 */
export function registerFunction(input: Function, [module, relativePath]: [string, string], abstract?: boolean): void {
  const modulePath = ManifestModuleUtil.withoutSourceExtension(relativePath);

  const metadata: FunctionMetadata = {
    id: input.name ? `${module}:${modulePath}#${input.name}` : `${module}:${modulePath}`,
    import: `${module}/${relativePath}`,
    module,
    modulePath,
    abstract
  };
  pending.add(input);
  Object.defineProperty(input, MetadataSymbol, { value: metadata });
}

/**
 * Flush all pending function registers
 */
export function flushPendingFunctions(): Function[] {
  const functions = [...pending];
  pending.clear();
  return functions;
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
    Object.defineProperty(cls, MetadataSymbol, { value: { id, import: id, module: id, modulePath: '' } });
    return cls;
  });
}
