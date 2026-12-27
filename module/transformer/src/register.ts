import type { NodeTransformer, Transformer, TransformerType, TransformPhase } from './types/visitor.ts';

const HandlersSymbol = Symbol.for('@travetto/transformer:handlers');

type TransformerWithHandlers = Transformer & { [HandlersSymbol]?: NodeTransformer[] };

/**
 * Get registered handlers for a built-in transformer class
 */
export function getTransformerHandlers(cls: TransformerWithHandlers, module: string): NodeTransformer[] {
  return (cls[HandlersSymbol] ?? []).map(handler => ({
    ...handler,
    key: `${module}:${handler.key}`,
    target: handler.target?.map(target => `${module}:${target}`)
  }));
}

// Store handlers in class
export function TransformerHandler(
  cls: TransformerWithHandlers,
  fn: Function,
  phase: TransformPhase,
  type: TransformerType,
  target?: string[]
): void {
  (cls[HandlersSymbol] ??= []).push({ key: fn.name, [phase]: fn.bind(cls), type, target });
}
