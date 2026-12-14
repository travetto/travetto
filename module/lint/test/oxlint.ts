import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

import { path } from '@travetto/manifest';
import { ExecUtil, RuntimeIndex } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { baseOxlintConfig } from '../support/oxlint.ts';

interface OxlintDiagnostic {
  code?: string;
  message: string;
}

@Suite()
export class OxlintRulesSuite {
  @Test('Verify no-restricted-imports blocks relative index barrel imports while allowing concrete and package imports')
  async verifyNoRelativeIndexBarrelImports(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'oxlint-barrel-test-')))
    );
    const configPath = path.join(tempDirectory, 'oxlint.config.mjs');
    const samplePath = path.join(tempDirectory, 'sample.ts');

    const restrictedImports = [
      "import { alpha } from './index.ts';",
      "import { beta } from '../index.ts';",
      "import { gamma } from '../../src/foo/index.js';",
      "import { delta } from './dir/index.tsx';",
      "import { epsilon } from '../dir/index.mjs';"
    ];
    const allowedImports = [
      "import { zeta } from './registry-index.ts';",
      "import { eta } from '../manifest-index.ts';",
      "import { theta } from '@travetto/foo/index.ts';",
      "import { iota } from '@travetto/foo';"
    ];

    try {
      await fs.promises.writeFile(
        configPath,
        `export default ${JSON.stringify({ rules: { 'no-restricted-imports': baseOxlintConfig.rules!['no-restricted-imports'] } })};\n`,
        'utf8'
      );
      await fs.promises.writeFile(samplePath, [...restrictedImports, ...allowedImports].join('\n'), 'utf8');

      const oxlintCommand = RuntimeIndex.resolvePackageCommand('oxlint', 'oxlint', '@travetto/lint');
      const result = await ExecUtil.getResult(spawn(process.argv0, [oxlintCommand, '--format', 'json', '-c', configPath, samplePath]), {
        catch: true
      });

      const parsed = JSON.parse(result.stdout) as { diagnostics?: OxlintDiagnostic[] };
      const restrictedDiagnostics = (parsed.diagnostics ?? []).filter(diagnostic => diagnostic.code === 'eslint(no-restricted-imports)');

      assert.strictEqual(restrictedDiagnostics.length, 5);
      for (const specifier of ['./index.ts', '../index.ts', '../../src/foo/index.js', './dir/index.tsx', '../dir/index.mjs']) {
        assert.ok(restrictedDiagnostics.some(diagnostic => diagnostic.message.includes(specifier)));
      }
      for (const allowedSpecifier of ['./registry-index.ts', '../manifest-index.ts', '@travetto/foo/index.ts', '@travetto/foo']) {
        assert(!restrictedDiagnostics.some(diagnostic => diagnostic.message.includes(`'${allowedSpecifier}'`)));
      }
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
