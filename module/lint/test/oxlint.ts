import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

import { path } from '@travetto/manifest';
import { ExecUtil, RuntimeIndex } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { baseOxlintConfig } from '@travetto/lint/support/oxlint.js';

interface OxlintDiagnostic {
  code?: string;
  message: string;
}

@Suite()
export class OxlintRulesSuite {
  @Test('Verify no-restricted-imports blocks bare package .ts/.tsx subpaths while allowing .js, .d.ts, and relative paths')
  async verifyNoRestrictedBareTsImports(): Promise<void> {
    const tempDirectory = path.toPosix(await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'oxlint-rules-test-'))));
    const configPath = path.join(tempDirectory, 'oxlint.config.mjs');
    const samplePath = path.join(tempDirectory, 'sample.ts');

    const restrictedImports = [
      "import { alpha } from '@travetto/foo/bar.ts';",
      "import { beta } from '@travetto/foo/crud.ts';",
      "import { gamma } from '@travetto/foo/d.ts';",
      "import { delta } from '@travetto/foo/view.tsx';",
      "export * from '@travetto/cli/doc/cli.basic.ts';"
    ];
    const allowedImports = [
      "import { epsilon } from './rel.ts';",
      "import { zeta } from '../rel.ts';",
      "import { eta } from '@travetto/foo/bar.js';",
      "import { theta } from '@travetto/foo';",
      "import 'find-my-way/index.d.ts';"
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
      const restrictedSpecifiers = [
        '@travetto/foo/bar.ts',
        '@travetto/foo/crud.ts',
        '@travetto/foo/d.ts',
        '@travetto/foo/view.tsx',
        '@travetto/cli/doc/cli.basic.ts'
      ];
      for (const specifier of restrictedSpecifiers) {
        assert.ok(restrictedDiagnostics.some(diagnostic => diagnostic.message.includes(specifier)));
      }
      for (const allowedSpecifier of ['./rel.ts', '../rel.ts', '@travetto/foo/bar.js', '@travetto/foo', 'find-my-way/index.d.ts']) {
        assert(!restrictedDiagnostics.some(diagnostic => diagnostic.message.includes(`'${allowedSpecifier}'`)));
      }
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
