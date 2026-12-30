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
