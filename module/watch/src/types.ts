import type { ChangeEventType, ManifestContext, ManifestModuleFolderType } from '@travetto/manifest';

export type WorkspaceChangeEvent = {
  module: string;
  file: string;
  action: ChangeEventType;
  sourceFile: string;
  folder: ManifestModuleFolderType;
};

export type OutputChangeEvent = {
  module: string;
  relativeFile: string;
  action: ChangeEventType;
  outputFile: string;
  import: string;
};

export type WorkspaceWatcherOptions = {
  context?: ManifestContext;
  signal?: AbortSignal;
  ignores?: string[];
};

export type OutputWatcherOptions = {
  context?: ManifestContext;
  signal?: AbortSignal;
  debounceMs?: number;
};
