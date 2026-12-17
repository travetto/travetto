// @trv-no-transform
import { ManifestUtil } from '@travetto/manifest';

await ManifestUtil.ensureManifest();

const { ExecutionManager } = await import('@travetto/cli');
await ExecutionManager.run(process.argv);
