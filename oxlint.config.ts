import { oxlintConfig } from '@travetto/lint/support/oxlint.js';

export default oxlintConfig({
  ignorePatterns: ['**/ui/**', '**/api-client/**']
});
