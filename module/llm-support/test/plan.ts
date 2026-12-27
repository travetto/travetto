import { assert, Suite, Test } from '@travetto/test';

import { buildPlans } from '../src/plan.ts';

@Suite()
class LlmSupportPlanTest {
  @Test()
  async buildsEmailPlans() {
    const output = await buildPlans({ categories: ['email'] });

    assert.greaterThan(output.plans.length, 0);
    assert.allSatisfy(output.plans, item => item.operationId.startsWith('email-'));
    assert.anySatisfy(output.snippets, item => item.capabilityTags.includes('email'));
  }

  @Test()
  async filtersPlanByOperationId() {
    const output = await buildPlans({ operations: ['create-web-route'] });

    assert.hasSize(output.plans, 1);
    assert.strictEqual(output.plans[0].operationId, 'create-web-route');
    assert.greaterThanOrEqual(output.plans[0].changes.length, 3);
    assert.anySatisfy(output.plans[0].changes, item => item.stepId === 'validate-assumptions');
    assert.anySatisfy(output.plans[0].changes, item => item.stepId === 'generate-artifacts');
    assert.anySatisfy(output.plans[0].changes, item => item.stepId === 'verify-output');
  }

  @Test()
  async excludesScopedOperationsByDefault() {
    const output = await buildPlans();

    assert.doesNotSatisfyAny(output.plans, item => item.operationId === 'excluded-lint-profile');
  }

  @Test()
  async includesScopedOperationsWhenRequested() {
    const output = await buildPlans({ includeExcluded: true, operations: ['excluded-lint-profile'] });

    assert.hasSize(output.plans, 1);
    assert.strictEqual(output.plans[0].operationId, 'excluded-lint-profile');
  }
}
