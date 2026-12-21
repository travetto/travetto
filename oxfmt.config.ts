const { oxfmtConfig } = await import('@travetto/lint/support/oxfmt.ts');
export default oxfmtConfig({
  ignorePatterns: [
    '**/ui/**',
    '**/api-client/**',
    '**/DOC.html',
    '**/README.md',
    'related/vscode-plugin/**/*.json',
    'related/vscode-plugin/**/*.md'
  ]
});
