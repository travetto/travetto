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
          className: baseConfig.className,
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
      className: baseConfig.className,
      import: baseConfig.import
    };
  }
  return baseConfig;
}

function combineMethods(suite: SuiteConfig, baseConfig: TestConfig, ...subConfig: Partial<TestConfig>[]): TestConfig {
  baseConfig.className = suite.className;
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
      const isAbstract = describeFunction(this.#cls)?.abstract;
      const importName = Runtime.getImport(this.#cls);
      this.#config = asFull<SuiteConfig>({
        class: this.#cls,
        className: this.#cls.name,
        tags: [],
        import: importName,
        tests: {},
        phaseHandlers: [],
        ...(isAbstract
          ? {
              skip: instance => !!describeFunction(instance.constructor)?.abstract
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
      const importName = Runtime.getImport(this.#cls);
      const config = asFull<TestConfig>({
        class: this.#cls,
        tags: [],
        declarationImport: importName,
        import: importName,
        methodName: method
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

    const schema = SchemaRegistryIndex.get(this.#cls);
    const schemaLines = schema.get().lines;
    this.#config.lineStart ??= schemaLines?.[0] ?? 0;
    this.#config.lineEnd ??= schemaLines?.[1] ?? 0;
    this.#config.sourceHash ??= TestModelUtil.computeSourceHash(this.#config.import, schemaLines);

    for (const test of Object.values(this.#config.tests)) {
      test.tags = [...new Set([...(test.tags ?? []), ...(this.#config.tags ?? [])])];
      const method = schema.getMethod(test.methodName);
      test.description ||= method.description;
      test.lineStart ??= method.lines?.[0] ?? 0;
      test.lineEnd ??= method.lines?.[1] ?? 0;
      test.lineBodyStart ??= method.lines?.[2] ?? 0;
      test.sourceHash ??= TestModelUtil.computeSourceHash(test.declarationImport ?? this.#config.import, method.lines);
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
