import { getConstructor } from '@travetto/runtime';
import { BindUtil, SchemaRegistryIndex, SchemaValidator, type ValidationError, ValidationResultError } from '@travetto/schema';

import type { CliCommandShape, ParsedState } from './types.ts';

const getSource = (source: string | undefined, defaultSource: ValidationError['source']): ValidationError['source'] => {
  switch (source) {
    case 'custom':
    case 'arg':
    case 'flag':
      return source;
    case undefined:
      return defaultSource;
    default:
      return 'custom';
  }
};

const transformErrors = (source: 'arg' | 'flag', error: unknown): ValidationError[] => {
  if (error instanceof ValidationResultError) {
    return error.details.errors.map(value => ({ source: getSource(value.source, source), ...value }));
  } else {
    throw error;
  }
};

const transformArgErrors = (error: unknown): ValidationError[] => transformErrors('arg', error);
const transformFlagErrors = (error: unknown): ValidationError[] => transformErrors('flag', error);

/**
 * Allows binding describing/binding inputs for commands
 */
export class CliCommandSchemaUtil {
  /**
   * Bind parsed inputs to command
   */
  static bindInput<T extends CliCommandShape>(command: T, state: ParsedState): unknown[] {
    const cls = getConstructor(command);
    const parameters = SchemaRegistryIndex.getConfig(cls).methods.main?.parameters ?? [];
    const bound: unknown[] = [];

    let argumentIndex = 0;
    for (const positional of state.positionals) {
      const parameter = parameters[argumentIndex];
      if (parameter?.array) {
        ((bound[argumentIndex] ??= []) as unknown[]).push(positional);
      } else {
        bound[argumentIndex] = positional;
        argumentIndex += 1;
      }
    }

    BindUtil.bindSchemaToObject(cls, command, state.values);
    return BindUtil.coerceMethodParams(cls, 'main', bound);
  }

  /**
   * Validate command shape with the given arguments
   */
  static async validate(command: CliCommandShape, args: unknown[]): Promise<typeof command> {
    const cls = getConstructor(command);
    const paramNames = SchemaRegistryIndex.get(cls)
      .getMethod('main')
      .parameters.map(config => config.name!);

    const results = await Promise.all([
      SchemaValidator.validate(cls, command).then(() => [], transformFlagErrors),
      SchemaValidator.validateMethod(cls, 'main', args, paramNames).then(() => [], transformArgErrors)
    ]);

    const errors = results.flat();
    if (errors.length) {
      throw new ValidationResultError(errors);
    }
    return command;
  }
}
