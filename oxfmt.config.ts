const { oxfmtConfig } = await import('@travetto/lint/support/oxfmt.js');
export default oxfmtConfig({
  ignorePatterns: ['**/ui/**', '**/api-client/**', '**/DOC.html', '**/README.md']
});
