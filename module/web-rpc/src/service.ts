import fs from 'node:fs/promises';
import path from 'node:path';

import { Inject, Injectable, PostConstruct } from '@travetto/di';
import { ManifestExtensionUtil } from '@travetto/manifest';
import { Runtime, RuntimeIndex } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';
import { ControllerRegistryIndex } from '@travetto/web';

import { clientFactory } from '../support/client/rpc.ts';
import type { WebRpcClient, WebRpcConfig } from './config.ts';

@Injectable({ autoInject: Runtime.localDevelopment })
export class WebRpcClientGeneratorService {
  @Inject()
  config: WebRpcConfig;

  @PostConstruct()
  async initialRender(): Promise<void> {
    await this.render();
  }

  async #getClasses(relativeTo: string): Promise<{ name: string; import: string }[]> {
    return ControllerRegistryIndex.getClasses()
      .filter(cls => {
        const entry = RuntimeIndex.getFromImport(SchemaRegistryIndex.resolveImport(cls));
        return entry && entry.role === 'std';
      })
      .filter(cls => SchemaRegistryIndex.getConfig(cls).private !== true)
      .map(config => {
        const entry = RuntimeIndex.getFromImport(SchemaRegistryIndex.resolveImport(config))!;
        return {
          name: config.name,
          import: path.relative(relativeTo, entry.outputFilePath)
        };
      });
  }

  async #resolveClientFile(importName: string): Promise<string> {
    const entry = RuntimeIndex.getFromImport(importName);
    if (!entry) {
      return '<unknown>';
    }
    const sourcePath = ManifestExtensionUtil.withExtension(entry.sourceFilePath, 'source');
    return (await fs.stat(sourcePath).catch(() => undefined)) ? sourcePath : entry.outputFilePath;
  }

  async renderProvider(config: WebRpcClient): Promise<void> {
    await fs.mkdir(config.output, { recursive: true });

    const classes = await this.#getClasses(config.output);

    const clientSourceFile = await this.#resolveClientFile('@travetto/web-rpc/support/client/rpc.ts');
    const clientOutputFile = path.resolve(config.output, path.basename(clientSourceFile));
    const clientSourceContents = await fs.readFile(clientSourceFile, 'utf8');

    const flavorSourceFile = await this.#resolveClientFile(`@travetto/web-rpc/support/client/rpc-${config.type}.ts`);
    const flavorOutputFile = path.resolve(config.output, path.basename(flavorSourceFile));
    const flavorSourceContents = (await fs.readFile(flavorSourceFile, 'utf8').catch(() => ''))
      .replaceAll(/^\s*\/\/\s*@ts-ignore[^\n]*\n/gms, '')
      .replaceAll(/^\/\/\s*#UNCOMMENT (.*)/gm, (_, line) => line);

    const factoryOutputFile = path.resolve(config.output, 'factory.ts');
    const factorySourceContents = [
      `import { ${clientFactory.name} } from './rpc.js';`,
      ...classes.map(cls => `import type { ${cls.name} } from '${cls.import}';`),
      '',
      `export const factory = ${clientFactory.name}<{`,
      ...classes.map(cls => `  ${cls.name}: ${cls.name};`),
      '}>();'
    ].join('\n');

    await fs.writeFile(clientOutputFile, clientSourceContents, 'utf8');
    await fs.writeFile(factoryOutputFile, factorySourceContents, 'utf8');

    if (flavorSourceContents) {
      await fs.writeFile(flavorOutputFile, flavorSourceContents, 'utf8');
    }
  }

  async render(): Promise<void> {
    for (const config of this.config.clients) {
      await this.renderProvider(config);
    }
  }
}
