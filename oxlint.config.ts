const { oxlintConfig } = await import('@travetto/lint/support/oxlint.js');
export default oxlintConfig({
  ignorePatterns: ['**/ui/**', '**/api-client/**']
});
