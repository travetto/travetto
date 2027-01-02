import fs from 'node:fs/promises';

import { CliCommand } from '@travetto/cli';
import { PackageUtil } from '@travetto/manifest';
import { Runtime, RuntimeIndex } from '@travetto/runtime';

type DocModuleMappingEntry = { name: string; displayName: string; description?: string };

/**
 * Generate module mapping for `@travetto/doc`
 */
@CliCommand()
export class DocModuleMapping {
  /** Output file for mapping */
  output = 'module/doc/src/mapping/module.ts';

  async main(): Promise<void> {
    const out: DocModuleMappingEntry[] = [];
    for (const module of Object.values(RuntimeIndex.manifest.modules)) {
      const pkg = PackageUtil.readPackage(Runtime.workspaceRelative(module.sourceFolder));
      if (pkg?.travetto?.displayName === undefined) {
        continue;
      }

      out.push({
        name: module.name,
        displayName: pkg.travetto.displayName,
        description: pkg.description
      });
    }
    const text: string[] = [];

    for (const module of out.toSorted((a, b) => a.name.localeCompare(b.name))) {
      text.push(`
  '${module.name}': {
    displayName: '${module.displayName}',
    description: '${module.description?.replaceAll("'", "\\'")}'
  }`);
    }

    await fs.writeFile(this.output, `export const MODULES = {${text.join(',')}\n};\n`, 'utf8');

    console.log(`Successfully wrote ${this.output}`);
  }
}
