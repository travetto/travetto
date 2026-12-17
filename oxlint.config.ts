const { oxlintConfig } = await import('@travetto/lint/support/oxlint.ts');
export default oxlintConfig({
  ignorePatterns: ['**/ui/**', '**/api-client/**']
});
