import assert from 'node:assert/strict';

import { AuthVerifyInterceptor } from '@travetto/auth-web';
import { Suite, Test } from '@travetto/test';

const base = {
  applies: true,
  matcher: () => {
    throw new Error('Function not implemented.');
  }
} as const;

@Suite()
class VerifierSuite {
  @Test()
  async testPermissions() {
    const interceptor = new AuthVerifyInterceptor();

    let cfg = interceptor.finalizeConfig({ endpoint: undefined!, config: { ...base, permissions: ['!c|d', 'a|b'] } });

    assert.strictEqual(cfg.matcher(new Set(['a', 'b'])), true);
    assert.strictEqual(cfg.matcher(new Set(['a', 'b', 'c', 'd'])), false);

    cfg = interceptor.finalizeConfig({ endpoint: undefined!, config: { ...base, permissions: ['!c', '!d', 'a', 'b'] } });
    assert.strictEqual(cfg.matcher(new Set(['a'])), true);
    assert.strictEqual(cfg.matcher(new Set(['b'])), true);
    assert.strictEqual(cfg.matcher(new Set(['a', 'b', 'c'])), false);

    cfg = interceptor.finalizeConfig({ endpoint: undefined!, config: { ...base, permissions: ['!c', '!d'] } });
    assert.strictEqual(cfg.matcher(new Set(['a'])), true);
    assert.strictEqual(cfg.matcher(new Set([])), true);
  }
}
