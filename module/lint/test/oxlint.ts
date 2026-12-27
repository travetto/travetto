import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import nativePath from 'node:path';

import { path } from '@travetto/manifest';
import { ExecUtil, RuntimeIndex } from '@travetto/runtime';
import { assert, Suite, Test } from '@travetto/test';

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
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'oxlint-barrel-test-')))
    );
    const configPath = nativePath.join(tempDirectory, 'oxlint.config.mjs');
    const samplePath = nativePath.join(tempDirectory, 'sample.ts');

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
        assert.notOk(restrictedDiagnostics.some(diagnostic => diagnostic.message.includes(`'${allowedSpecifier}'`)));
      }
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify prefer-explicit-assert preserves typeof type guards and rewrites strictEqual typeof checks')
  async verifyTypeofAssertRule(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'oxlint-assert-test-')))
    );
    const configPath = nativePath.join(tempDirectory, 'oxlint.config.mjs');
    const samplePath = nativePath.join(tempDirectory, 'sample.ts');

    const lines = [
      "import assert from 'node:assert/strict';",
      'const value: unknown = "hello";',
      "assert(typeof value === 'string');",
      "assert(typeof value !== 'number');",
      "assert('string' === typeof value);",
      "assert.strictEqual(typeof value, 'string');",
      "assert.notStrictEqual(typeof value, 'number');",
      'assert(value === "hello");'
    ];

    try {
      await fs.promises.writeFile(
        configPath,
        `export default ${JSON.stringify({
          jsPlugins: baseOxlintConfig.jsPlugins,
          rules: { 'travetto/prefer-explicit-assert': 'error' }
        })};\n`,
        'utf8'
      );
      await fs.promises.writeFile(samplePath, `${lines.join('\n')}\n`, 'utf8');

      const oxlintCommand = RuntimeIndex.resolvePackageCommand('oxlint', 'oxlint', '@travetto/lint');
      const result = await ExecUtil.getResult(
        spawn(process.argv0, [oxlintCommand, '--fix', '--format', 'json', '-c', configPath, samplePath]),
        {
          catch: true
        }
      );

      const parsed = JSON.parse(result.stdout) as { diagnostics?: OxlintDiagnostic[] };
      const assertDiagnostics = (parsed.diagnostics ?? []).filter(diagnostic => diagnostic.code === 'travetto(prefer-explicit-assert)');
      assert.strictEqual(assertDiagnostics.length, 0);

      const updated = await fs.promises.readFile(samplePath, 'utf8');
      assert.ok(updated.includes("assert(typeof value === 'string');"));
      assert.ok(updated.includes("assert(typeof value !== 'number');"));
      assert.ok(updated.includes("assert('string' === typeof value);"));
      assert.ok(updated.includes("assert(typeof value === 'string');"));
      assert.ok(updated.includes("assert(typeof value !== 'number');"));
      assert.ok(updated.includes('assert.strictEqual(value, "hello");'));
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify no-restricted-imports enforces node:assert/strict')
  async verifyStrictAssertImportRule(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'oxlint-strict-assert-test-')))
    );
    const configPath = nativePath.join(tempDirectory, 'oxlint.config.mjs');
    const samplePath = nativePath.join(tempDirectory, 'sample.ts');

    const restrictedImports = ["import assert from 'node:assert';"];
    const allowedImports = ["import strictAssert from 'node:assert/strict';"];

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

      assert.strictEqual(restrictedDiagnostics.length, 1);
      assert.ok(restrictedDiagnostics.some(diagnostic => diagnostic.message.includes("'node:assert'")));
      assert.notOk(
        restrictedDiagnostics.some(diagnostic => diagnostic.message.includes("Use 'node:assert/strict' instead of 'node:assert/strict'"))
      );
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  @Test('Verify unicorn/prefer-node-protocol enforces node: prefix for built-ins')
  async verifyPreferNodeProtocolRule(): Promise<void> {
    const tempDirectory = path.toPosix(
      await fs.promises.realpath(await fs.promises.mkdtemp(nativePath.join(os.tmpdir(), 'oxlint-node-protocol-test-')))
    );
    const configPath = nativePath.join(tempDirectory, 'oxlint.config.mjs');
    const samplePath = nativePath.join(tempDirectory, 'sample.ts');

    const lines = ["import path from 'path';", "import fs from 'node:fs';", 'console.log(path, fs);'];

    try {
      await fs.promises.writeFile(
        configPath,
        `export default ${JSON.stringify({
          plugins: ['unicorn'],
          rules: { 'unicorn/prefer-node-protocol': baseOxlintConfig.rules!['unicorn/prefer-node-protocol'] }
        })};\n`,
        'utf8'
      );
      await fs.promises.writeFile(samplePath, `${lines.join('\n')}\n`, 'utf8');

      const oxlintCommand = RuntimeIndex.resolvePackageCommand('oxlint', 'oxlint', '@travetto/lint');
      const result = await ExecUtil.getResult(
        spawn(process.argv0, [oxlintCommand, '--fix', '--format', 'json', '-c', configPath, samplePath]),
        {
          catch: true
        }
      );

      const parsed = JSON.parse(result.stdout) as { diagnostics?: OxlintDiagnostic[] };
      const protocolDiagnostics = (parsed.diagnostics ?? []).filter(diagnostic => diagnostic.code === 'unicorn(prefer-node-protocol)');
      assert.strictEqual(protocolDiagnostics.length, 0);

      const updated = await fs.promises.readFile(samplePath, 'utf8');
      assert.ok(updated.includes("import path from 'node:path';"));
      assert.ok(updated.includes("import fs from 'node:fs';"));
    } finally {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true });
    }
  }
}
