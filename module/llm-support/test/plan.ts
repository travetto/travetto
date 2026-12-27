import { assert, Suite, Test } from '@travetto/test';

import { buildPlans } from '../src/plan.ts';

@Suite()
class LlmSupportPlanTest {
  @Test()
  async buildsEmailPlans() {
    const output = await buildPlans({ categories: ['email'] });

    assert.greaterThan(output.plans.length, 0);
    assert.ok(output.plans.every(item => item.operationId.startsWith('email-')));
    assert.some(output.snippets, item => item.capabilityTags.includes('email'));
  }

  @Test()
  async filtersPlanByOperationId() {
    const output = await buildPlans({ operations: ['create-web-route'] });

    assert.hasSize(output.plans, 1);
    assert.strictEqual(output.plans[0].operationId, 'create-web-route');
    assert.greaterThanOrEqual(output.plans[0].changes.length, 3);
    assert.some(output.plans[0].changes, item => item.stepId === 'validate-assumptions');
    assert.some(output.plans[0].changes, item => item.stepId === 'generate-artifacts');
    assert.some(output.plans[0].changes, item => item.stepId === 'verify-output');
  }

  @Test()
  async excludesScopedOperationsByDefault() {
    const output = await buildPlans();

    assert.notOk(output.plans.some(item => item.operationId === 'excluded-lint-profile'));
  }

  @Test()
  async includesScopedOperationsWhenRequested() {
    const output = await buildPlans({ includeExcluded: true, operations: ['excluded-lint-profile'] });

    assert.hasSize(output.plans, 1);
    assert.strictEqual(output.plans[0].operationId, 'excluded-lint-profile');
  }
}
