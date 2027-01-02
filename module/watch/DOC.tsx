/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';
import { BaseWatcher, OutputWatcher, WorkspaceWatcher } from '@travetto/watch';

export const text = (
  <>
    <c.StdHeader />
    This module provides file system watching primitives for Travetto workspaces and compiled outputs. It builds on{' '}
    {d.module('@travetto/manifest')} to classify workspace file changes, keep generated manifests synchronized, and stream coalesced change
    batches as async iterables.
    <c.Section title="Workspace Watching">
      {WorkspaceWatcher} monitors workspace source and resource folders while ignoring {d.path('node_modules')}, dotfiles, and compiled
      output directories. When source or package files change, it updates or rebuilds the workspace manifest and yields coalesced batches of
      workspace change events.
    </c.Section>
    <c.Section title="Output Watching">
      {OutputWatcher} monitors compiled JavaScript outputs under each workspace module&apos;s output directory with configurable debouncing.
      This allows tools such as {d.module('@travetto/cli')} and {d.module('@travetto/test')} to react to completed compilations without
      coupling directly to the compiler process.
    </c.Section>
    <c.Section title="Custom Watchers">
      {BaseWatcher} provides the shared async-iterable lifecycle ({d.method('start')}, {d.method('close')}, {d.method('watch')},{' '}
      {d.method('watchBatch')}) and {d.input('AbortSignal')} integration used by both watcher implementations.
    </c.Section>
  </>
);
