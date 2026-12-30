/**
 * Options for environment variable overrides
 */
export type EnvVarOptions = {
  /**
   * Environment variable names to check (in order) for overrides
   */
  names?: string[];
  /**
   * Expand `$NAME` and `${NAME}` tokens from `process.env`
   */
  expand?: boolean;
};
