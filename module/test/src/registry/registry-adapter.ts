import type { RegistryAdapter } from '@travetto/registry';
import { asFull, type Class, describeFunction, Runtime, RuntimeError, safeAssign } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';

import type { SuiteConfig } from '../model/suite.ts';
import type { TestConfig } from '../model/test.ts';
import { TestModelUtil } from '../model/util.ts';

function combineClasses(baseConfig: SuiteConfig, ...subConfig: Partial<SuiteConfig>[]): SuiteConfig {
  for (const config of subConfig) {
    if (config.tags) {
      baseConfig.tags = [...new Set([...(baseConfig.tags ?? []), ...config.tags])];
    }
    baseConfig.skip = config.skip ?? baseConfig.skip;

    if (config.phaseHandlers) {
      baseConfig.phaseHandlers = [...(baseConfig.phaseHandlers ?? []), ...config.phaseHandlers];
    }

    if (config.tests) {
      for (const [key, test] of Object.entries(config.tests ?? {})) {
        baseConfig.tests[key] = {
          ...test,
          class: baseConfig.class,
          classId: baseConfig.classId,
          import: baseConfig.import
        };
      }
    }
  }
  return baseConfig;
}

function combineWithParent(baseConfig: SuiteConfig, parentConfig: SuiteConfig): SuiteConfig {
  baseConfig.tags = [...(parentConfig.tags ?? []), ...(baseConfig.tags ?? [])];
  baseConfig.skip = baseConfig.skip ?? parentConfig.skip;
  baseConfig.phaseHandlers = [...(parentConfig.phaseHandlers ?? []), ...(baseConfig.phaseHandlers ?? [])];
  for (const [key, test] of Object.entries(parentConfig.tests ?? {})) {
    baseConfig.tests[key] = {
      ...test,
      class: baseConfig.class,
      classId: baseConfig.classId,
      import: baseConfig.import
    };
  }
  return baseConfig;
}

function combineMethods(suite: SuiteConfig, baseConfig: TestConfig, ...subConfig: Partial<TestConfig>[]): TestConfig {
  baseConfig.classId = suite.classId;
  baseConfig.import = suite.import;
  for (const config of subConfig) {
    safeAssign(baseConfig, config, {
      tags: [...(baseConfig.tags ?? []), ...(config.tags ?? [])]
    });
  }
  return baseConfig;
}

export class SuiteRegistryAdapter implements RegistryAdapter<SuiteConfig> {
  #cls: Class;
  #config: SuiteConfig;

  constructor(cls: Class) {
    this.#cls = cls;
  }

  register(...data: Partial<SuiteConfig>[]): SuiteConfig {
    if (!this.#config) {
      const { lines, abstract: isAbstract } = describeFunction(this.#cls) ?? {};
      const importName = Runtime.getImport(this.#cls);
      this.#config = asFull<SuiteConfig>({
        class: this.#cls,
        classId: this.#cls.Ⲑid,
        tags: [],
        import: importName,
        lineStart: lines?.[0],
        lineEnd: lines?.[1],
        sourceHash: TestModelUtil.computeSourceHash(importName, lines?.[0], lines?.[1]),
        tests: {},
        phaseHandlers: [],
        ...(isAbstract
          ? {
              skip: instance => !!describeFunction(instance.constructor).abstract
            }
          : {})
      });
    }
    combineClasses(this.#config, ...data);
    return this.#config;
  }

  registerTest(method: string, ...data: Partial<TestConfig>[]): TestConfig {
    const suite = this.register();

    if (!(method in this.#config.tests)) {
      const { lines } = describeFunction(this.#cls)?.methods?.[method] ?? {};
      const importName = Runtime.getImport(this.#cls);
      const config = asFull<TestConfig>({
        class: this.#cls,
        tags: [],
        declarationImport: importName,
        import: importName,
        lineStart: lines?.[0],
        lineEnd: lines?.[1],
        lineBodyStart: lines?.[2],
        methodName: method,
        sourceHash: TestModelUtil.computeSourceHash(importName, lines?.[0], lines?.[1])
      });
      this.#config.tests[method] = config;
    }

    const result = this.#config.tests[method];
    combineMethods(suite, result, ...data);
    return result;
  }

  finalize(parent?: SuiteConfig): void {
    if (parent) {
      combineWithParent(this.#config, parent);
    }

    for (const test of Object.values(this.#config.tests)) {
      test.tags = [...new Set([...(test.tags ?? []), ...(this.#config.tags ?? [])])];
      test.description ||= SchemaRegistryIndex.get(this.#cls).getMethod(test.methodName).description;
    }
  }

  get(): SuiteConfig {
    return this.#config;
  }

  getMethod(method: string): TestConfig {
    const test = this.#config.tests[method];
    if (!test) {
      throw new RuntimeError(`Test not registered: ${method} on ${this.#cls.name}`);
    }
    return test;
  }
}
