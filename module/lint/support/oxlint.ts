import { fileURLToPath } from 'node:url';

import { defineConfig, type OxlintConfig } from 'oxlint';

const assertPluginPath = fileURLToPath(new URL('./oxlint-assert-plugin.js', import.meta.url));

export const baseOxlintConfig: OxlintConfig = {
  plugins: ['typescript', 'unicorn', 'oxc', 'import'],
  jsPlugins: [assertPluginPath],
  categories: {
    correctness: 'error'
  },
  rules: {
    'travetto/prefer-explicit-assert': 'error',
    'import/newline-after-import': 'error',
    'no-var': 'error',
    'prefer-const': [
      'error',
      {
        destructuring: 'all',
        ignoreReadBeforeAssign: true
      }
    ],
    'no-unused-vars': 'off',
    'no-restricted-imports': [
      'error',
      {
        paths: [
          {
            name: 'node:assert',
            message: "Use 'node:assert/strict' instead of 'node:assert'."
          }
        ],
        patterns: [
          {
            regex: '^\\..*/index\\.(ts|tsx|js|mjs)$',
            message: 'Do not import internal directory barrels directly; import concrete module files instead.'
          }
        ]
      }
    ],
    '@typescript-eslint/no-unused-vars': 'off',
    '@typescript-eslint/consistent-type-imports': [
      'error',
      {
        prefer: 'type-imports',
        fixStyle: 'inline-type-imports'
      }
    ],
    '@typescript-eslint/no-non-null-assertion': 'off',
    '@typescript-eslint/no-empty-interface': 'off',
    '@typescript-eslint/no-empty-object-type': 'off',
    '@typescript-eslint/ban-ts-comment': 'off',
    '@typescript-eslint/no-explicit-any': 'off',
    '@typescript-eslint/no-wrapper-object-types': 'off',
    'no-cond-assign': 'off',
    'no-unused-expressions': 'off',
    'no-unused-private-class-members': 'off',
    'no-unassigned-vars': 'off',
    'no-useless-escape': 'off',
    'unicorn/prefer-at': 'error',
    'unicorn/prefer-node-protocol': 'error',
    'unicorn/no-useless-spread': 'off',
    'unicorn/no-useless-fallback-in-spread': 'off',
    'unicorn/prefer-string-starts-ends-with': 'off',
    'unicorn/no-new-array': 'off'
  },
  overrides: [
    {
      files: ['**/test/**', '**/support/test/**', '**/doc/**', '**/doc-exec/**', '**/global-test/**', '**/DOC.tsx'],
      rules: {
        'prefer-const': 'off'
      }
    }
  ],
  ignorePatterns: ['**/fixtures/**', '**/resources/**']
};

export function oxlintConfig(overrides: Partial<OxlintConfig> = {}): OxlintConfig {
  return defineConfig({
    ...baseOxlintConfig,
    ...overrides,
    rules: {
      ...baseOxlintConfig.rules,
      ...overrides.rules
    },
    ignorePatterns: [...(baseOxlintConfig.ignorePatterns ?? []), ...(overrides.ignorePatterns ?? [])],
    overrides: [...(baseOxlintConfig.overrides ?? []), ...(overrides.overrides ?? [])]
  });
}
