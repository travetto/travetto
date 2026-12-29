import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Suite, Test } from '@travetto/test';

import { LintRegisterUtil } from '../support/register.ts';

@Suite()
class LintRegisterSuite {
  @Test()
  async verifyCreatesAndMergesVscodeConfig() {
    const workspaceDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'trv-lint-register-'));
    try {
      await LintRegisterUtil.registerVscodeSettings(workspaceDirectory);
      await LintRegisterUtil.registerVscodeExtensions(workspaceDirectory);

      const settingsFile = path.join(workspaceDirectory, '.vscode', 'settings.json');
      const extensionsFile = path.join(workspaceDirectory, '.vscode', 'extensions.json');

      const createdSettings = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
      assert.strictEqual(createdSettings['editor.defaultFormatter'], 'oxc.oxc-vscode');
      assert.strictEqual(createdSettings['editor.formatOnSave'], true);
      assert.strictEqual(createdSettings['files.insertFinalNewline'], true);
      assert.strictEqual(createdSettings['[json]'], undefined);
      assert.strictEqual(createdSettings['[jsonc]'], undefined);
      assert.strictEqual(createdSettings['[markdown]'], undefined);

      const createdExtensions = JSON.parse(await fs.readFile(extensionsFile, 'utf8'));
      assert.deepStrictEqual(createdExtensions.recommendations, ['oxc.oxc-vscode']);

      // Preserve existing settings and avoid duplicating recommendations on re-run
      await fs.writeFile(
        settingsFile,
        JSON.stringify({
          'editor.formatOnSave': false,
          '[json]': { 'editor.tabSize': 4 }
        })
      );
      await fs.writeFile(extensionsFile, JSON.stringify({ recommendations: ['esbenp.prettier-vscode', 'oxc.oxc-vscode'] }));

      await LintRegisterUtil.registerVscodeSettings(workspaceDirectory);
      await LintRegisterUtil.registerVscodeExtensions(workspaceDirectory);

      const mergedSettings = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
      assert.strictEqual(mergedSettings['editor.defaultFormatter'], 'oxc.oxc-vscode');
      assert.strictEqual(mergedSettings['editor.formatOnSave'], false);
      assert.strictEqual(mergedSettings['files.insertFinalNewline'], true);
      assert.deepStrictEqual(mergedSettings['[json]'], { 'editor.tabSize': 4 });

      const mergedExtensions = JSON.parse(await fs.readFile(extensionsFile, 'utf8'));
      assert.deepStrictEqual(mergedExtensions.recommendations, ['esbenp.prettier-vscode', 'oxc.oxc-vscode']);
    } finally {
      await fs.rm(workspaceDirectory, { recursive: true, force: true });
    }
  }

  @Test()
  async verifySkipsJsoncWithoutOverwriting() {
    const workspaceDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'trv-lint-register-jsonc-'));
    try {
      const vscodeDirectory = path.join(workspaceDirectory, '.vscode');
      await fs.mkdir(vscodeDirectory, { recursive: true });
      const settingsFile = path.join(vscodeDirectory, 'settings.json');
      const originalContent = '{\n  // comment\n  "editor.tabSize": 2,\n}\n';
      await fs.writeFile(settingsFile, originalContent);

      await LintRegisterUtil.registerVscodeSettings(workspaceDirectory);
      assert.strictEqual(await fs.readFile(settingsFile, 'utf8'), originalContent);
    } finally {
      await fs.rm(workspaceDirectory, { recursive: true, force: true });
    }
  }
}
