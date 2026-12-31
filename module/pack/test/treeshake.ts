import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { rolldown } from 'rolldown';

import { RuntimeIndex } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { travettoEntryPlugin } from '../support/rolldown/rolldown-travetto-entry.ts';

@Suite()
class PackTreeShakeTests {
  @Test()
  async verifySrcAndIndexImportsDiscardNamespace() {
    const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'trv-pack-treeshake-'));
    try {
      const entryFile = path.join(tempDirectory, 'entry.js');
      const sourceFile = path.join(tempDirectory, 'source.js');
      const supportFile = path.join(tempDirectory, 'support.js');

      await fs.writeFile(
        sourceFile,
        [
          'export function used() { return "USED_VALUE"; }',
          'export function unused() { return "DEAD_SRC_EXPORT"; }',
          'console.log("SRC_SIDE_EFFECT");'
        ].join('\n')
      );
      await fs.writeFile(
        supportFile,
        ['export function usedSupport() { return "USED_SUPPORT"; }', 'export function extraSupport() { return "KEPT_SUPPORT_EXPORT"; }'].join(
          '\n'
        )
      );
      await fs.writeFile(entryFile, `import { used } from './source.js'; console.log(used());`);

      const originalGetEntry = RuntimeIndex.getEntry.bind(RuntimeIndex);
      RuntimeIndex.getEntry = (file: string) => {
        if (file === sourceFile) {
          return {
            id: '@test/pkg/src/source.ts',
            import: '@test/pkg/src/source.ts',
            module: '@test/pkg',
            sourceFilePath: sourceFile,
            outputFilePath: sourceFile,
            moduleFile: 'src/source.ts',
            role: 'std',
            type: 'ts'
          };
        }
        if (file === supportFile) {
          return {
            id: '@test/pkg/support/service.demo.ts',
            import: '@test/pkg/support/service.demo.ts',
            module: '@test/pkg',
            sourceFilePath: supportFile,
            outputFilePath: supportFile,
            moduleFile: 'support/service.demo.ts',
            role: 'std',
            type: 'ts'
          };
        }
        return originalGetEntry(file);
      };

      try {
        const plugin = travettoEntryPlugin({
          output: {},
          entry: entryFile,
          files: [sourceFile, supportFile],
          ignore: new Set(),
          external: []
        });

        const build = await rolldown({
          input: entryFile,
          platform: 'node',
          plugins: [plugin]
        });

        const { output } = await build.generate({ format: 'esm', codeSplitting: false });
        const code = output[0].code;

        assert.equal(code.includes('USED_VALUE'), true, 'Expected used export from src/ file');
        assert.equal(code.includes('SRC_SIDE_EFFECT'), true, 'Expected side effect from src/ file');
        assert.equal(code.includes('DEAD_SRC_EXPORT'), false, 'Expected unused export in src/ file to be tree-shaken');
        assert.equal(code.includes('KEPT_SUPPORT_EXPORT'), true, 'Expected support/ file namespace exports to remain intact');
      } finally {
        RuntimeIndex.getEntry = originalGetEntry;
      }
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
