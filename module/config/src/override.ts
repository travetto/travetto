import { type Any, asFull, type Class } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';

export const OverrideConfigSymbol = Symbol.for('@travetto/config:overrides');

const ENV_VARIABLE_PATTERN = /\$\{([a-z_][a-z0-9_]{0,127})\}|\$([a-z_][a-z0-9_]{0,127})/gi;

/**
 * Options for environment variable overrides
 */
export type EnvVarOptions = {
  /**
   * Fallback environment variable names to check if the primary name is unset
   */
  fallbackNames?: string[];
  /**
   * Expand `$NAME` and `${NAME}` tokens from `process.env`
   */
  expand?: boolean;
};

/**
 * Configuration Override
 */
export type OverrideConfig = {
  namespace?: string;
  fields?: Record<string, () => unknown | undefined>;
};

/**
 * Utility for managing override configuration via SchemaRegistryIndex
 */
export class ConfigOverrideUtil {
  static getOverrideConfig(cls: Class<Any>): OverrideConfig | undefined {
    return SchemaRegistryIndex.get(cls).getMetadata<OverrideConfig>(OverrideConfigSymbol);
  }

  static getAllOverrideConfigs(): Required<OverrideConfig>[] {
    const out: Required<OverrideConfig>[] = [];
    for (const cls of SchemaRegistryIndex.getClasses()) {
      const config = this.getOverrideConfig(cls);
      if (config?.fields && config.namespace) {
        out.push(asFull(config));
      }
    }
    return out;
  }

  static setOverrideConfigField(cls: Class<Any>, field: string, names: string[], options?: EnvVarOptions): void {
    const env = SchemaRegistryIndex.getForRegister(cls).registerMetadata<OverrideConfig>(OverrideConfigSymbol, {});

    (env.fields ??= {})[field] = (): string | undefined => {
      const key = names.find(name => !!process.env[name]);
      const value = key ? process.env[key] : undefined;
      if (!value || !options?.expand) {
        return value;
      }
      const expanded = value.replace(ENV_VARIABLE_PATTERN, (_, braced?: string, bare?: string) => {
        const target = braced ?? bare;
        return target ? (process.env[target] ?? '') : '';
      });
      return expanded || undefined;
    };
  }

  static setOverrideConfig(cls: Class<Any>, namespace: string): void {
    SchemaRegistryIndex.getForRegister(cls).registerMetadata<OverrideConfig>(OverrideConfigSymbol, { namespace });
  }
}
