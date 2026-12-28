import { CliCommand, type CliCommandShape, cliTpl } from '@travetto/cli';
import type { IndexedModule } from '@travetto/manifest';
import { ExecUtil, type ExecutionResult, Runtime, RuntimeError } from '@travetto/runtime';

import { RepoExecUtil } from './bin/exec.ts';
import { PackageManager } from './bin/package-manager.ts';

/**
 * Publish unpublished workspace modules to the package registry.
 *
 * The command performs a staleness scan first, builds dist/, validates packed tarballs, then publishes candidates.
 * Dry-run mode is enabled by default.
 */
@CliCommand()
export class RepoPublishCommand implements CliCommandShape {
  /** Dry Run? */
  dryRun = true;

  /** OTP Token */
  otp?: string;

  #reportFailures(title: string, failures: [IndexedModule, string][]): void {
    console.error(cliTpl`\n${{ title }}`);
    console.error(cliTpl`${'-'.repeat(50)}`);
    const nameWidth = Math.max(...failures.map(([module]) => module.name.length));
    for (const [module, reason] of failures) {
      console.error(cliTpl`${{ identifier: module.name.padStart(nameWidth, ' ') }}: ${{ description: reason }}`);
    }
    process.exitCode = 1;
  }

  async main(): Promise<void> {
    const published = await RepoExecUtil.execOnModules('workspace', module => PackageManager.isPublished(module), {
      filter: module => !!module.workspace && !module.internal,
      progressMessage: module => `Checking published [%completed/%total] -- ${module?.name ?? ''}`,
      showStderr: false,
      showProgressList: true,
      isSuccess: () => true
    });

    const unpublished = [...published.entries()]
      .filter(([, result]) => !PackageManager.validatePublishedResult(result))
      .map(([module]) => module);

    if (this.dryRun) {
      console.log(
        'Unpublished modules',
        unpublished.map(module => module.sourceFolder)
      );
    }

    if (unpublished.length === 0) {
      return;
    }

    let otp = this.otp?.trim() || undefined;
    if (!this.dryRun) {
      if (await PackageManager.needsLogin()) {
        throw new RuntimeError('NPM login is required to publish. Please run "npm login" to authenticate.');
      }
      if (!otp && (await PackageManager.needsOtp())) {
        otp = await PackageManager.requestOtp();
      }
    }

    await ExecUtil.getResult(ExecUtil.spawnPackageCommand('trvc', ['-b'], { cwd: Runtime.workspace.path, stdio: 'inherit' }));

    const unpublishedSet = new Set(unpublished);

    const packResults = await RepoExecUtil.execOnModules('workspace', module => PackageManager.dryRunPackaging(module), {
      progressMessage: module => `Validating [%completed/%total] -- ${module?.name ?? ''} (Failed %failed)`,
      showStdout: false,
      showStderr: false,
      showProgressList: true,
      filter: module => unpublishedSet.has(module)
    });

    const validationFailures: [IndexedModule, string][] = [];
    for (const [module, result] of packResults.entries()) {
      try {
        await PackageManager.validatePackedTarball(module, result);
      } catch (error) {
        validationFailures.push([module, error instanceof Error ? error.message : `${error}`]);
      }
    }

    if (validationFailures.length > 0) {
      this.#reportFailures('Failed to validate the following modules:', validationFailures);
      return;
    }

    if (this.dryRun) {
      return;
    }

    let remainingUnpublished = unpublishedSet;
    if (!otp) {
      const [firstModule, ...remainingModules] = unpublished;
      console.log(cliTpl`Publishing ${{ identifier: firstModule.name }} first to complete interactive authentication...`);
      const firstResult = await ExecUtil.getResult(PackageManager.publish(firstModule, false, undefined, true), { catch: true });
      if (!firstResult.valid) {
        this.#reportFailures('Failed to publish the following modules:', [[firstModule, PackageManager.classifyPublishError(firstResult)]]);
        return;
      }
      remainingUnpublished = new Set(remainingModules);
    }

    if (remainingUnpublished.size === 0) {
      return;
    }

    const results: Map<IndexedModule, ExecutionResult> = await RepoExecUtil.execOnModules(
      'workspace',
      module => PackageManager.publish(module, false, otp),
      {
        progressMessage: module => `Publishing [%completed/%total] -- ${module?.name ?? ''} (Failed %failed)`,
        showStdout: false,
        showStderr: false,
        showProgressList: true,
        filter: module => remainingUnpublished.has(module)
      }
    );

    const failures = [...results.entries()].filter(([, result]) => !result.valid);
    if (failures.length > 0) {
      this.#reportFailures(
        'Failed to publish the following modules:',
        failures.map(([module, result]) => [module, PackageManager.classifyPublishError(result)])
      );
    }
  }
}
