import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Suite, Test } from '@travetto/test';

import { Compiler } from '../src/compiler.ts';
import { formatHelp, formatVersion, parseArgs } from '../support/flags.ts';

@Suite()
class CompilerCliTests {
  @Test()
  verifyDefaultAndBuildFlags() {
    assert.deepStrictEqual(parseArgs([]), { mode: 'build', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['-b']), { mode: 'build', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['--build']), { mode: 'build', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['-f']), { mode: 'build', noEmit: false, warnings: [], force: true });
    assert.deepStrictEqual(parseArgs(['-b', '--force']), { mode: 'build', noEmit: false, warnings: [], force: true });
    assert.deepStrictEqual(parseArgs(['-w', '-f']), { mode: 'watch', noEmit: false, warnings: [], force: true });
  }

  @Test()
  verifyWatchAndCleanFlags() {
    assert.deepStrictEqual(parseArgs(['-w']), { mode: 'watch', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['--watch']), { mode: 'watch', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['--clean']), { mode: 'clean', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['-b', '--clean']), { mode: 'clean', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['--clean', '-b']), { mode: 'clean', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['--clean', '-w']), { mode: 'clean', noEmit: false, warnings: [] });
  }

  @Test()
  verifyNoEmitHelpAndVersionFlags() {
    assert.deepStrictEqual(parseArgs(['--noEmit']), { mode: 'build', noEmit: true, warnings: [] });
    assert.deepStrictEqual(parseArgs(['-b', '--noEmit']), { mode: 'build', noEmit: true, warnings: [] });
    assert.deepStrictEqual(parseArgs(['-w', '--noEmit']), { mode: 'watch', noEmit: true, warnings: [] });
    assert.deepStrictEqual(parseArgs(['-h']), { mode: 'build', noEmit: false, warnings: [], help: true });
    assert.deepStrictEqual(parseArgs(['--help']), { mode: 'build', noEmit: false, warnings: [], help: true });
    assert.deepStrictEqual(parseArgs(['-v']), { mode: 'build', noEmit: false, warnings: [], version: true });
    assert.deepStrictEqual(parseArgs(['--version']), { mode: 'build', noEmit: false, warnings: [], version: true });
  }

  @Test()
  verifyProjectAndUnknownWarnings() {
    assert.deepStrictEqual(parseArgs(['-p', 'tsconfig.custom.json']), {
      mode: 'build',
      noEmit: false,
      warnings: ['-p is ignored, the compiler always targets the workspace']
    });
    assert.deepStrictEqual(parseArgs(['--project', 'tsconfig.custom.json']), {
      mode: 'build',
      noEmit: false,
      warnings: ['-p is ignored, the compiler always targets the workspace']
    });
    assert.deepStrictEqual(parseArgs(['--project=tsconfig.custom.json']), {
      mode: 'build',
      noEmit: false,
      warnings: ['-p is ignored, the compiler always targets the workspace']
    });
    assert.deepStrictEqual(parseArgs(['-p', 'tsconfig.custom.json', '--noEmit']), {
      mode: 'build',
      noEmit: true,
      warnings: ['-p is ignored, the compiler always targets the workspace']
    });
    assert.deepStrictEqual(parseArgs(['-b', '--unknown', 'extra']), {
      mode: 'build',
      noEmit: false,
      warnings: ["Unknown option '--unknown' ignored", "Unknown option 'extra' ignored"]
    });
  }

  @Test()
  verifyHelpAndVersionFormatting() {
    const help = formatHelp();
    assert(help.includes('trvc [options]'));
    assert(help.includes('-b, --build'));
    assert(help.includes('-w, --watch'));
    assert(help.includes('-f, --force'));
    assert(help.includes('--clean'));
    assert(help.includes('--noEmit'));

    const version = formatVersion();
    assert(/^trvc \S+ \(TypeScript \S+\)$/.test(version));
  }

  @Test()
  verifyDroppedEventsDetectionAndResetWindow() {
    assert.strictEqual(
      Compiler.isDroppedEventsError(new Error('Events were dropped by the FSEvents client. File system must be re-scanned.')),
      true
    );
    assert.strictEqual(Compiler.isDroppedEventsError(new Error('Permission denied')), false);
    assert.strictEqual(Compiler.isDroppedEventsError('Events were dropped by the FSEvents client'), false);

    const timestamps: number[] = [];
    assert.strictEqual(Compiler.recordWatcherReset(timestamps, 1_000), true);
    assert.strictEqual(Compiler.recordWatcherReset(timestamps, 2_000), true);
    assert.strictEqual(Compiler.recordWatcherReset(timestamps, 3_000), true);
    assert.strictEqual(Compiler.recordWatcherReset(timestamps, 4_000), false);
    // After the 60s rolling window expires, resets are allowed again
    assert.strictEqual(Compiler.recordWatcherReset(timestamps, 65_000), true);
  }

  @Test({ timeout: 30_000 })
  async verifyWatchRestartsOnClean() {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'trvc-clean-watch-'));
    const trvcBinary = fileURLToPath(new URL('../../bin/trvc.js', import.meta.url));
    const childEnvironment: NodeJS.ProcessEnv = { ...process.env };
    delete childEnvironment.TRV_ROLE;

    let watchProcess: ReturnType<typeof spawn> | undefined;

    try {
      await fs.mkdir(path.join(tempRoot, 'src'), { recursive: true });
      await fs.writeFile(path.join(tempRoot, 'package.json'), JSON.stringify({ name: 'test-app', type: 'module', version: '1.0.0' }));
      await fs.writeFile(
        path.join(tempRoot, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            outDir: 'dist',
            declaration: true,
            strict: true
          },
          include: ['src/**/*']
        })
      );
      await fs.writeFile(path.join(tempRoot, 'src/index.ts'), 'export const value: number = 1;\n');

      let output = '';
      watchProcess = spawn(process.execPath, [trvcBinary, '--watch'], {
        cwd: tempRoot,
        env: childEnvironment,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      watchProcess.stdout?.on('data', chunk => {
        output += chunk.toString();
      });
      watchProcess.stderr?.on('data', chunk => {
        output += chunk.toString();
      });

      const waitFor = async (predicate: () => boolean | Promise<boolean>, label: string, timeoutMs = 15_000): Promise<void> => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          if (await predicate()) {
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.fail(`Timed out waiting for ${label}\nOutput:\n${output}`);
      };

      const distFile = path.join(tempRoot, 'dist/src/index.js');
      const manifestFile = path.join(tempRoot, '.trv/manifest.json');
      const fileExists = (file: string): Promise<boolean> =>
        fs.stat(file).then(
          () => true,
          () => false
        );

      await waitFor(() => output.includes('Watching for file changes.'), 'initial watch ready');
      assert.strictEqual(await fileExists(distFile), true);
      assert.strictEqual(await fileExists(manifestFile), true);

      const cleanProcess = spawn(process.execPath, [trvcBinary, '--clean'], {
        cwd: tempRoot,
        env: childEnvironment,
        stdio: 'ignore'
      });
      const exitCode = await new Promise<number | null>(resolve => cleanProcess.once('exit', resolve));
      assert.strictEqual(exitCode, 0);

      await waitFor(() => output.includes('Restarting compiler:'), 'watch restart');
      await waitFor(() => output.split('Watching for file changes.').length >= 3, 'rebuilt watch ready');
      assert.strictEqual(await fileExists(distFile), true);
      assert.strictEqual(await fileExists(manifestFile), true);
    } finally {
      if (watchProcess && watchProcess.exitCode === null) {
        watchProcess.kill('SIGTERM');
        await new Promise(resolve => watchProcess?.once('exit', resolve));
      }
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  }
}
