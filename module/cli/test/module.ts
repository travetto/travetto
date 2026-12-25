import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';

import { CliModuleUtil } from '../src/module.ts';
import { CliScmUtil } from '../src/scm.ts';

@Suite()
class CliModuleTests {
  @Test()
  async verifyFindChangedPathsIgnoresPackageManagerFiles() {
    const originalFindChangedFiles = CliScmUtil.findChangedFiles;
    try {
      CliScmUtil.findChangedFiles = async () => [
        'package.json',
        'package-lock.json',
        'yarn.lock',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml',
        'module/cli/package.json',
        'module/cli/pnpm-lock.yaml',
        'module/cli/src/module.ts',
        'module/cli/my-package.json'
      ];

      const paths = await CliModuleUtil.findChangedPaths({ since: 'HEAD~1' });
      assert.deepStrictEqual(paths, ['module/cli/src/module.ts', 'module/cli/my-package.json']);
    } finally {
      CliScmUtil.findChangedFiles = originalFindChangedFiles;
    }
  }
}
