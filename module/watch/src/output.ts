import type { Event as ParcelEvent } from '@parcel/watcher';

import { type ChangeEventType, type IndexedModule, ManifestIndex, ManifestModuleUtil } from '@travetto/manifest';

import { BaseWatcher } from './base.ts';
import type { OutputChangeEvent, OutputWatcherOptions } from './types.ts';
import { coalesceChange, coalesceParcelEvents, findOwningModule } from './util.ts';

const OUTPUT_IGNORES = ['node_modules', '.*/**', '**/node_modules/**', '**/.*/**'];
const NON_OUTPUT_FOLDERS = ['src', 'test', 'doc', 'resources', 'support', 'bin'];

/**
 * Watches compiled workspace outputs (<pkg>/dist) with a sliding debounce
 */
export class OutputWatcher extends BaseWatcher<OutputChangeEvent> {
  #debounceMs: number;
  #workspaceModules: IndexedModule[] = [];
  #pending = new Map<string, ChangeEventType>();
  #timer?: ReturnType<typeof setTimeout>;

  constructor(options: OutputWatcherOptions = {}) {
    super(options);
    this.#debounceMs = options.debounceMs ?? 200;
  }

  async onStart(): Promise<void> {
    const manifest = await this.ensureManifest();
    this.#workspaceModules = new ManifestIndex(manifest).getWorkspaceModules();
    const sourceFolderIgnores = this.#workspaceModules.flatMap(module =>
      NON_OUTPUT_FOLDERS.map(folder => (module.sourceFolder ? `${module.sourceFolder}/${folder}` : folder))
        .filter(folder => module.outputFolder !== folder && !module.outputFolder.startsWith(`${folder}/`))
        .flatMap(folder => [folder, `${folder}/**`])
    );
    const ignores = [...new Set([...OUTPUT_IGNORES, ...sourceFolderIgnores])];
    const { subscribe } = await import('@parcel/watcher');
    const subscription = await subscribe(
      this.context.workspace.path,
      (error, events) => {
        if (error) {
          this.fail(error);
          return;
        }
        this.#handleEvents(events);
      },
      { ignore: ignores }
    );
    this.setSubscription(subscription);
  }

  #resolveOutputEvent(file: string, action: ChangeEventType): OutputChangeEvent | undefined {
    if (ManifestModuleUtil.getFileType(file) !== 'js') {
      return undefined;
    }

    const owner = findOwningModule(this.#workspaceModules, file);
    if (!owner) {
      return undefined;
    }

    const distPrefix = `${owner.outputPath}/`;
    if (!file.startsWith(distPrefix)) {
      return undefined;
    }
    const moduleFile = file.slice(distPrefix.length);

    return {
      module: owner.name,
      moduleFile,
      action,
      outputFilePath: file,
      import: `${owner.name}/${moduleFile}`
    };
  }

  #handleEvents(rawEvents: ParcelEvent[]): void {
    if (this.isClosed()) {
      return;
    }

    let matched = false;
    for (const [file, action] of coalesceParcelEvents(rawEvents)) {
      if (this.#resolveOutputEvent(file, action)) {
        coalesceChange(this.#pending, file, action);
        matched = true;
      }
    }

    if (!matched && !this.#pending.size) {
      return;
    }

    if (this.#timer) {
      clearTimeout(this.#timer);
    }
    this.#timer = setTimeout(() => {
      this.#flush();
    }, this.#debounceMs);
  }

  #flush(): void {
    this.#timer = undefined;
    if (this.isClosed() || !this.#pending.size) {
      return;
    }
    const batch: OutputChangeEvent[] = [];
    for (const [file, action] of this.#pending) {
      const event = this.#resolveOutputEvent(file, action);
      if (event) {
        batch.push(event);
      }
    }
    this.#pending.clear();
    this.enqueue(batch);
  }

  onClose(): void {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    this.#pending.clear();
  }
}
