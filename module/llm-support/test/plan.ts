import assert from 'node:assert/strict';

import { Suite, Test } from '@travetto/test';

import { buildPlans } from '../src/plan.ts';

@Suite()
class LlmSupportPlanTest {
  @Test()
  async buildsEmailPlans() {
    const output = await buildPlans({ categories: ['email'] });

    assert.greaterThan(output.plans.length, 0);
    assert(output.plans.every(item => item.operationId.startsWith('email-')));
    assert(output.snippets.some(item => item.capabilityTags.includes('email')));
  }

  @Test()
  async filtersPlanByOperationId() {
    const output = await buildPlans({ operations: ['create-web-route'] });

    assert.strictEqual(output.plans.length, 1);
    assert.strictEqual(output.plans[0].operationId, 'create-web-route');
    assert(output.plans[0].changes.length >= 3);
    assert(output.plans[0].changes.some(item => item.stepId === 'validate-assumptions'));
    assert(output.plans[0].changes.some(item => item.stepId === 'generate-artifacts'));
    assert(output.plans[0].changes.some(item => item.stepId === 'verify-output'));
  }

  @Test()
  async excludesScopedOperationsByDefault() {
    const output = await buildPlans();

    assert(!output.plans.some(item => item.operationId === 'excluded-lint-profile'));
  }

  @Test()
  async includesScopedOperationsWhenRequested() {
    const output = await buildPlans({ includeExcluded: true, operations: ['excluded-lint-profile'] });

    assert.strictEqual(output.plans.length, 1);
    assert.strictEqual(output.plans[0].operationId, 'excluded-lint-profile');
  }
}
