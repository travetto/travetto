import { CliCommand, type CliCommandShape } from '@travetto/cli';
import { Runtime } from '@travetto/runtime';

import { LintRegisterUtil } from './register.ts';

/**
 * Generate the workspace oxlint, oxfmt, cspell, and VS Code configuration entry files.
 *
 * This bootstraps `oxlint.config.ts`, `oxfmt.config.ts`, `cspell.json`, `.vscode/settings.json`,
 * and `.vscode/extensions.json` to align editor formatting with the framework-provided rules.
 */
@CliCommand({})
export class LintRegisterCommand implements CliCommandShape {
  async main(): Promise<void> {
    await LintRegisterUtil.registerAll(Runtime.workspaceRelative());
  }
}
