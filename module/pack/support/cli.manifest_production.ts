import { CliCommand, type CliCommandShape, CliUtil } from '@travetto/cli';
import { getManifestContext, ManifestUtil } from '@travetto/manifest';
import { Env } from '@travetto/runtime';

/**
 * Generate the production project manifest
 */
@CliCommand()
export class ManifestProductionCommand implements CliCommandShape {
  finalize(): void {
    Env.DEBUG.set(false);
  }

  /**
   * Build and write the production manifest to a file or stdout
   */
  async main(output?: string): Promise<void> {
    const context = getManifestContext();
    const manifest = ManifestUtil.createProductionManifest(await ManifestUtil.buildManifest(context));
    if (output) {
      await ManifestUtil.writeManifestToFile(output, manifest);
      console.log(`Wrote manifest to ${output}`);
    } else {
      await CliUtil.writeAndEnsureComplete(manifest);
    }
  }
}
