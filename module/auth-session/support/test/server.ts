import assert from 'node:assert/strict';

import { type AuthContext, AuthenticationError } from '@travetto/auth';
import type { SessionContext, SessionService } from '@travetto/auth-session';
import { type AsyncContext, WithAsyncContext } from '@travetto/context';
import { Inject } from '@travetto/di';
import type { Class } from '@travetto/runtime';
import { Suite, Test } from '@travetto/test';

import { InjectableSuite } from '@travetto/di/support/test/suite.ts';
import { ModelSuite } from '@travetto/model/support/test/suite.ts';

@Suite()
@ModelSuite()
@InjectableSuite()
export abstract class AuthSessionServerSuite<T> {
  timeScale = 1;
  serviceClass: Class<T>;
  configClass: Class;

  @Inject()
  auth: AuthContext;

  @Inject()
  session: SessionService;

  @Inject()
  sessionContext: SessionContext;

  @Inject()
  context: AsyncContext;

  @WithAsyncContext()
  @Test()
  async testSessionEstablishment() {
    this.auth.principal = {
      id: 'auth-id',
      details: {},
      sessionId: 'session-id'
    };

    assert.strictEqual(this.sessionContext.get(), undefined);
    assert.strictEqual(await this.session.load(), undefined);

    const session = this.sessionContext.get(true);
    assert.strictEqual(session.id, this.auth.principal.sessionId);
    session.data = { name: 'bob' };
    await this.session.persist();

    this.sessionContext.set(undefined); // Disconnect

    assert.notStrictEqual(await this.session.load(), undefined);
    const session2 = this.sessionContext.get(true);
    assert.strictEqual(session2.data?.name, 'bob');

    this.auth.principal = {
      id: 'auth-id',
      details: {},
      sessionId: 'session-id-alt'
    };

    this.sessionContext.set(undefined); // Disconnect

    assert.strictEqual(await this.session.load(), undefined);
    const session3 = this.sessionContext.get(true);
    assert.deepStrictEqual(session3.data, {});
  }

  @WithAsyncContext()
  @Test()
  async testUnauthenticatedSession() {
    assert.throws(() => this.sessionContext.get(true), AuthenticationError);
  }
}
