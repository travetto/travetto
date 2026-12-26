import { CliCommand, type CliCommandShape, cliTpl } from '@travetto/cli';
import { Registry } from '@travetto/registry';
import { Env, Runtime, ShutdownManager } from '@travetto/runtime';

import { EmailCompiler } from '../src/compiler.ts';
import { EmailCompileUtil } from '../src/util.ts';

/**
 * Compile all email templates into generated runtime artifacts.
 *
 * The command discovers templated inputs (for example, `.email.html`) and emits
 * compiled outputs used at runtime (html/text/subject variants). With watch
 * enabled, recompilation runs automatically on matching template changes.
 */
@CliCommand()
export class EmailCompileCommand implements CliCommandShape {
  /** Recompile templates whenever source templates change. */
  watch?: boolean;

  finalize(): void {
    Env.DEBUG.set(false);
    Env.TRV_ROLE.set('build');
  }

  async main(): Promise<void> {
    await Registry.init();

    // Let the engine template
    const locations = await EmailCompiler.compileAll();
    console!.log(cliTpl`Successfully compiled ${{ param: `${locations.length}` }} templates`);
    for (const location of locations) {
      console!.log(cliTpl`  * ${{ param: Runtime.stripWorkspacePath(location) }}`);
    }

    if (this.watch) {
      const { WorkspaceWatcher } = await import('@travetto/watch');
      await new WorkspaceWatcher({
        signal: ShutdownManager.signal,
        filter: event => event.action !== 'delete' && EmailCompileUtil.isTemplateFile(event.sourceFilePath)
      }).watch(event => EmailCompiler.spawnCompile(event.sourceFilePath));
    }
  }
}
