import { type Class, RuntimeError, toClassId } from '@travetto/runtime';

function getName(symbol: symbol): string {
  return symbol.toString().split(/[()]/g)[1];
}

export class InjectionError extends RuntimeError {
  constructor(message: string, target: Class | Function, qualifiers?: symbol[]) {
    const targetId = toClassId(target);
    super(`${message}: [${targetId}]${qualifiers ? `[${qualifiers.map(getName)}]` : ''}`, {
      category: 'notfound',
      details: {
        qualifiers: qualifiers?.map(getName),
        target: targetId
      }
    });
  }
}
