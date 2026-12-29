import type { RegistryAdapter } from '@travetto/registry';
import { type Class, castTo, classConstruct, markManagedClass, safeAssign } from '@travetto/runtime';
import { CONSTRUCTOR_PROPERTY, SchemaRegistryIndex } from '@travetto/schema';

import { getDefaultQualifier, type InjectableCandidate, type InjectableConfig } from '../types.ts';

function combineInjectableCandidates<T extends InjectableCandidate>(base: T, ...overrides: Partial<T>[]): typeof base {
  for (const override of overrides) {
    safeAssign(base, override);
  }
  return base;
}

function combineClasses<T extends InjectableConfig>(base: T, ...overrides: Partial<T>[]): typeof base {
  for (const override of overrides) {
    if (override.candidates) {
      base.candidates = { ...base.candidates, ...override.candidates };
    }
    if (override.postConstruct) {
      base.postConstruct = [...base.postConstruct, ...override.postConstruct];
    }
  }
  return base;
}

export class DependencyRegistryAdapter implements RegistryAdapter<InjectableConfig> {
  #cls: Class;
  #config: InjectableConfig;

  constructor(cls: Class) {
    this.#cls = cls;
  }

  register(...data: Partial<InjectableConfig<unknown>>[]): InjectableConfig<unknown> {
    this.#config ??= { class: this.#cls, candidates: {}, postConstruct: [] };
    return combineClasses(this.#config, ...data);
  }

  registerFactory(method: string, ...data: Partial<InjectableCandidate>[]): InjectableCandidate {
    const { candidates } = this.register();
    candidates[method] ??= {
      class: this.#cls,
      method,
      enabled: true,
      factory: undefined!,
      candidateType: undefined!
    };
    return combineInjectableCandidates(candidates[method], ...data);
  }

  registerClass(...data: Partial<InjectableCandidate>[]): InjectableCandidate {
    return this.registerFactory(CONSTRUCTOR_PROPERTY, ...data, {
      factory: (...args: unknown[]) => classConstruct(this.#cls, args),
      candidateType: this.#cls
    });
  }

  get(): InjectableConfig<unknown> {
    return this.#config;
  }

  finalize(parent?: InjectableConfig): void {
    for (const method of Object.keys(this.#config.candidates)) {
      const candidate = this.#config.candidates[method];
      const returnType = SchemaRegistryIndex.get(candidate.class).getMethodReturnType(method);
      if (typeof returnType?.type === 'function') {
        const target = castTo<Class>(returnType.type);
        markManagedClass(target);
        candidate.candidateType = target;
        candidate.qualifier ??= getDefaultQualifier(target);
      }
    }
    // Inherit post construct from parent
    this.#config.postConstruct = [...(parent?.postConstruct ?? []), ...this.#config.postConstruct].sort(
      (a, b) => (a.priority ?? 1) - (b.priority ?? 1)
    );
  }

  getCandidateConfigs(): InjectableCandidate[] {
    return Object.values(this.#config.candidates)
      .filter(item => (item.enabled ?? true) === true || (typeof item.enabled === 'function' && item.enabled()))
      .filter(item => item.method !== CONSTRUCTOR_PROPERTY || !SchemaRegistryIndex.getOptional(item.candidateType)?.get().abstract);
  }
}
