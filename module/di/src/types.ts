import type { Class } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';

export type ResolutionType = 'strict' | 'loose' | 'any';

/**
 * State of a Dependency
 */
export interface Dependency<T = unknown> {
  /**
   * Whether or not resolution of dependency should be flexible,
   * or should be strict.  Default is strict.
   */
  resolution?: ResolutionType;
  /**
   * Actual reference to a Class
   */
  target?: Class<T>;
  /**
   * Qualifier symbol
   */
  qualifier?: symbol;
}

/**
 * Injectable candidate
 */
export interface InjectableCandidate<T = unknown> {
  /**
   * Reference for the class
   */
  class: Class<T>;
  /**
   * Method that is injectable on class
   */
  method: string;
  /**
   * Method handle
   */
  factory: (...args: unknown[]) => T | Promise<T>;
  /**
   * The type of the candidate
   */
  candidateType: Class;
  /**
   * Is this injectable enabled
   */
  enabled?: boolean | (() => boolean);
  /**
   * Is this the primary instance
   */
  primary?: boolean;
  /**
   * Should the target be constructed on startup
   */
  autoInject?: boolean;
  /**
   * Actual reference to a Class
   */
  target?: Class;
  /**
   * Qualifier symbol
   */
  qualifier?: symbol;
}

/** Post Construct Handler */
export type PostConstructor<T> = {
  operation: (this: T) => Promise<unknown> | unknown;
  priority: number;
};

/**
 * Full injectable configuration for a class
 */
export interface InjectableConfig<T = unknown> {
  /**
   * Reference for the class
   */
  class: Class<T>;
  /**
   * Candidates that are injectable
   */
  candidates: Record<string, InjectableCandidate>;
  /**
   * Post construct methods to run after construction of the instance
   */
  postConstruct: PostConstructor<T>[];
}

const defaultQualifiers = new WeakMap<Class, symbol>();

export function getDefaultQualifier(cls: Class): symbol {
  let qualifier = defaultQualifiers.get(cls);
  if (!qualifier) {
    qualifier = Symbol(SchemaRegistryIndex.toClassId(cls));
    defaultQualifiers.set(cls, qualifier);
  }
  return qualifier;
}

export const PrimaryCandidateSymbol = Symbol();
