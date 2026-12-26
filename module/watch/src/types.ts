import type { ChangeEventType, ManifestContext, ManifestModuleFolderType } from '@travetto/manifest';

export type WorkspaceChangeEvent = {
  module: string;
  file: string;
  action: ChangeEventType;
  sourceFilePath: string;
  folder: ManifestModuleFolderType;
};

export type OutputChangeEvent = {
  module: string;
  moduleFile: string;
  action: ChangeEventType;
  outputFilePath: string;
  import: string;
};

export type WatcherOptions<T> = {
  context?: ManifestContext;
  signal?: AbortSignal;
  filter?: (event: T) => boolean;
};

export type WorkspaceWatcherOptions = WatcherOptions<WorkspaceChangeEvent> & {
  ignores?: string[];
};

export type OutputWatcherOptions = WatcherOptions<OutputChangeEvent> & {
  debounceMs?: number;
};
