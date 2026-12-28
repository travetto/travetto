import type {} from '@travetto/runtime';

declare module '@travetto/runtime' {
  interface EnvData {
    /**
     * Determines desired log format
     * @default text
     */
    TRV_LOG_FORMAT: 'json' | 'text';
    /**
     * Log output location
     * @default console
     */
    TRV_LOG_OUTPUT: 'console' | 'file' | string;
  }
}
