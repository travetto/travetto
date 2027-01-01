import fs from 'node:fs/promises';
import path from 'node:path';

import { CliCommand, type CliCommandShape } from '@travetto/cli';
import { ManifestModuleUtil, PackageUtil } from '@travetto/manifest';
import { Env, ExecUtil, Runtime, ShutdownManager } from '@travetto/runtime';
import { MinLength, Validator } from '@travetto/schema';

/**
 * Generate documentation outputs from a module `DOC.tsx` entry file.
 *
 * Supports multiple output formats/targets and optional watch mode for
 * iterative documentation authoring.
 */
@CliCommand()
@Validator(async cmd => {
  const docFile = path.resolve(cmd.input);
  if (!(await fs.stat(docFile, { throwIfNoEntry: false }))) {
    return { message: `input: ${cmd.input} does not exist`, path: 'input', source: 'flag', kind: 'invalid' };
  }
})
export class DocCommand implements CliCommandShape {
  /** Input File */
  input = 'DOC.tsx';

  /** Outputs */
  @MinLength(1)
  outputs: string[] = PackageUtil.readPackage(Runtime.mainSourcePath)?.travetto?.doc?.outputs ??
    PackageUtil.readPackage(Runtime.workspace.path)?.travetto?.doc?.outputs ?? ['README.md'];

  /** Hooks */
  hooks: string[] =
    PackageUtil.readPackage(Runtime.mainSourcePath)?.travetto?.doc?.hooks ??
    PackageUtil.readPackage(Runtime.workspace.path)?.travetto?.doc?.hooks ??
    [];

  /** Watch? */
  watch = false;

  finalize(): void {
    Env.DEBUG.set(false);
    Env.TRV_ROLE.set('doc');
    Env.TRV_CLI_IPC.clear();
    Env.TRV_LOG_PLAIN.set(true);
    Env.FORCE_COLOR.set(false); // Prevent restarting
  }

  async runWatch(): Promise<void> {
    const { OutputWatcher, WorkspaceWatcher } = await import('@travetto/watch');
    const [first, ...args] = process.argv.slice(2).filter(arg => !/(-w|--watch)/.test(arg));
    const runRender = async (): Promise<void> => {
      const subProcess = ExecUtil.spawnPackageCommand('trv', [first, ...args], {
        cwd: Runtime.mainSourcePath,
        env: { ...process.env, ...Env.TRV_LOG_LEVEL.export('error') },
        stdio: 'inherit'
      });
      await ExecUtil.getResult(subProcess, { catch: true });
    };
    const isDocOutput = (moduleFile: string): boolean => {
      const folder = ManifestModuleUtil.getFolderKeyOptional(moduleFile);
      return moduleFile === 'DOC.js' || folder === 'doc' || folder === 'support';
    };

    await Promise.all([
      new WorkspaceWatcher({
        signal: ShutdownManager.signal,
        filter: event => event.sourceFilePath === this.input || event.folder === 'doc' || event.folder === 'support'
      }).watchBatch(runRender),
      new OutputWatcher({
        signal: ShutdownManager.signal,
        filter: event => isDocOutput(event.moduleFile)
      }).watchBatch(runRender)
    ]);
  }

  async render(): Promise<void> {
    const { DocRenderer } = await import('../src/render/renderer.ts');
    const ctx = await DocRenderer.get(this.input, Runtime);
    const outputs = this.outputs.map(output =>
      output.includes('.') ? [path.extname(output).replace('.', ''), path.resolve(output)] : ([output, null] as const)
    );

    const rendered: Record<string, string> = {};

    for (const [format, out] of outputs) {
      const result = await ctx.render(format);
      rendered[format] = result;
      if (out) {
        const finalName = path.resolve(out);
        await fs.writeFile(finalName, result, 'utf8');
        console.log(`Wrote docs ${Runtime.stripWorkspacePath(finalName)}`);
      } else {
        process.stdout.write(result);
      }
    }

    if (outputs.some(([, out]) => !!out)) {
      for (const hookTarget of this.hooks) {
        const { hook } = await Runtime.importFrom<{ hook: (_: typeof rendered) => Promise<void> }>(hookTarget);
        await hook(rendered);
      }
    }
  }

  main(): Promise<void> {
    this.input = path.resolve(this.input);

    return this.watch ? this.runWatch() : this.render();
  }
}
