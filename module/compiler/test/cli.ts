import assert from 'node:assert';

import { Suite, Test } from '@travetto/test';

import { formatHelp, formatVersion, parseArgs } from '../support/flags.ts';

@Suite()
class CompilerCliTests {
  @Test()
  verifyDefaultAndBuildFlags() {
    assert.deepStrictEqual(parseArgs([]), { mode: 'build', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['-b']), { mode: 'build', noEmit: false, warnings: [] });
    assert.deepStrictEqual(parseArgs(['--build']), { mode: 'build', noEmit: false, warnings: [] });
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
    assert.ok(help.includes('trvc [options]'));
    assert.ok(help.includes('-b, --build'));
    assert.ok(help.includes('-w, --watch'));
    assert.ok(help.includes('--clean'));
    assert.ok(help.includes('--noEmit'));

    const version = formatVersion();
    assert.match(version, /^trvc \S+ \(TypeScript \S+\)$/);
  }
}
