import fs from 'node:fs/promises';
import path from 'node:path';

import { JSONUtil } from '@travetto/runtime';

const VSCODE_OXFMT_EXTENSION = 'oxc.oxc-vscode';
const VSCODE_SETTINGS_DEFAULTS: Record<string, unknown> = {
  'editor.formatOnSave': true,
  'files.insertFinalNewline': true,
  '[json]': { 'editor.defaultFormatter': VSCODE_OXFMT_EXTENSION },
  '[jsonc]': { 'editor.defaultFormatter': VSCODE_OXFMT_EXTENSION },
  '[markdown]': { 'editor.defaultFormatter': VSCODE_OXFMT_EXTENSION }
};
const OXLINT_CONFIG_CONTENT = `
const { oxlintConfig } = await import('@travetto/lint/support/oxlint.ts');
export default oxlintConfig({
  // Override here
});
`.trimStart();
const OXFMT_CONFIG_CONTENT = `
const { oxfmtConfig } = await import('@travetto/lint/support/oxfmt.ts');
export default oxfmtConfig({
  // Override here
});
`.trimStart();
const CSPELL_CONFIG = { import: ['@travetto/lint/resources/cspell.json'] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Helpers for bootstrapping workspace lint, format, spell-check, and VS Code config files
 */
export class LintRegisterUtil {
  static async #readJsonObject(filePath: string): Promise<Record<string, unknown> | 'invalid' | undefined> {
    if (!(await fs.stat(filePath, { throwIfNoEntry: false }))) {
      return undefined;
    }
    try {
      const parsed: unknown = JSONUtil.fromUTF8(await fs.readFile(filePath, 'utf8'));
      return parsed === undefined ? undefined : isRecord(parsed) ? parsed : 'invalid';
    } catch {
      return 'invalid';
    }
  }

  static async #writeIfMissing(filePath: string, label: string, content: string): Promise<void> {
    if (!(await fs.stat(filePath, { throwIfNoEntry: false }))) {
      await fs.writeFile(filePath, content);
      console.log(`Wrote ${label} to ${filePath}`);
    } else {
      console.log(`${label} already present ${filePath}`);
    }
  }

  /**
   * Bootstrap `oxlint.config.ts` if absent
   */
  static async registerOxlint(workspacePath: string): Promise<void> {
    await this.#writeIfMissing(path.join(workspacePath, 'oxlint.config.ts'), 'lint config', OXLINT_CONFIG_CONTENT);
  }

  /**
   * Bootstrap `oxfmt.config.ts` if absent
   */
  static async registerOxfmt(workspacePath: string): Promise<void> {
    await this.#writeIfMissing(path.join(workspacePath, 'oxfmt.config.ts'), 'format config', OXFMT_CONFIG_CONTENT);
  }

  /**
   * Bootstrap `cspell.json` if absent
   */
  static async registerCspell(workspacePath: string): Promise<void> {
    await this.#writeIfMissing(path.join(workspacePath, 'cspell.json'), 'cspell config', `${JSONUtil.toUTF8Pretty(CSPELL_CONFIG)}\n`);
  }

  /**
   * Create `.vscode/settings.json` or merge missing oxfmt alignment settings
   */
  static async registerVscodeSettings(workspacePath: string): Promise<void> {
    const settingsOutput = path.join(workspacePath, '.vscode', 'settings.json');
    const existing = await this.#readJsonObject(settingsOutput);
    if (existing === 'invalid') {
      console.log(`Skipping VS Code settings (non-JSON/JSONC content): ${settingsOutput}`);
      return;
    }

    const settings: Record<string, unknown> = existing ? { ...existing } : {};
    let changed = !existing;
    for (const [key, defaultValue] of Object.entries(VSCODE_SETTINGS_DEFAULTS)) {
      if (!(key in settings)) {
        settings[key] = isRecord(defaultValue) ? { ...defaultValue } : defaultValue;
        changed = true;
      } else if (isRecord(defaultValue) && isRecord(settings[key])) {
        const section: Record<string, unknown> = { ...settings[key] };
        let sectionChanged = false;
        for (const [nestedKey, nestedValue] of Object.entries(defaultValue)) {
          if (!(nestedKey in section)) {
            section[nestedKey] = nestedValue;
            sectionChanged = true;
          }
        }
        if (sectionChanged) {
          settings[key] = section;
          changed = true;
        }
      }
    }

    if (changed) {
      await fs.mkdir(path.dirname(settingsOutput), { recursive: true });
      await fs.writeFile(settingsOutput, `${JSONUtil.toUTF8Pretty(settings)}\n`);
      console.log(`${existing ? 'Updated' : 'Wrote'} VS Code settings to ${settingsOutput}`);
    } else {
      console.log(`VS Code settings already configured ${settingsOutput}`);
    }
  }

  /**
   * Create `.vscode/extensions.json` or append the oxfmt extension recommendation if missing
   */
  static async registerVscodeExtensions(workspacePath: string): Promise<void> {
    const extensionsOutput = path.join(workspacePath, '.vscode', 'extensions.json');
    const existing = await this.#readJsonObject(extensionsOutput);
    if (existing === 'invalid') {
      console.log(`Skipping VS Code extensions (non-JSON/JSONC content): ${extensionsOutput}`);
      return;
    }

    const extensions: Record<string, unknown> = existing ? { ...existing } : {};
    const recommendations = Array.isArray(extensions.recommendations)
      ? extensions.recommendations.filter((entry): entry is string => typeof entry === 'string')
      : [];

    if (!recommendations.includes(VSCODE_OXFMT_EXTENSION)) {
      extensions.recommendations = [...recommendations, VSCODE_OXFMT_EXTENSION];
      await fs.mkdir(path.dirname(extensionsOutput), { recursive: true });
      await fs.writeFile(extensionsOutput, `${JSONUtil.toUTF8Pretty(extensions)}\n`);
      console.log(`${existing ? 'Updated' : 'Wrote'} VS Code extensions to ${extensionsOutput}`);
    } else {
      console.log(`VS Code extensions already configured ${extensionsOutput}`);
    }
  }

  /**
   * Bootstrap all workspace lint, format, spell-check, and VS Code configuration files
   */
  static async registerAll(workspacePath: string): Promise<void> {
    await this.registerOxlint(workspacePath);
    await this.registerOxfmt(workspacePath);
    await this.registerCspell(workspacePath);
    await this.registerVscodeSettings(workspacePath);
    await this.registerVscodeExtensions(workspacePath);
  }
}
