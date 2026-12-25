import assert from 'node:assert/strict';

import { CommonRegex } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';

@Suite()
export class RegExpTest {
  @Test()
  telephone() {
    assert.match('555-555-5545', CommonRegex.telephone);
    assert.match('5555555555', CommonRegex.telephone);

    assert.doesNotMatch('555-535-522d4', CommonRegex.telephone, 'Should not be a valid telephone number');
  }

  @Test()
  email() {
    assert.match('a@b.com', CommonRegex.email);
    assert.match('c@d.com', CommonRegex.email);

    assert.doesNotMatch('d@', CommonRegex.email);
  }

  @Test()
  simpleName() {
    assert.match('Billy Bob', CommonRegex.simpleName);
    assert.match('Samuel Sammy', CommonRegex.simpleName);

    assert.doesNotMatch('5ro', CommonRegex.simpleName);
  }

  @Test()
  uuid() {
    assert.match('c7b3d88b77ef4e4b9f29d28b14e9f56a', CommonRegex.uuid);
    assert.match('C7B3D88B77EF4E4B9F29D28B14E9F56A', CommonRegex.uuid);

    assert.doesNotMatch('c7b3d88b-77ef-4e4b9f29d28b14e9f56a', CommonRegex.uuid, 'Should not match hyphenated uuid');
    assert.doesNotMatch('C7B3D88B-77EF4E4B9F29D28B14E9F56A', CommonRegex.uuid, 'Should not match hyphenated uuid');
    assert.doesNotMatch('not-a-uuid', CommonRegex.uuid);
    assert.doesNotMatch('c7b3d88b77ef4e4b9f29d28b14e9f56g', CommonRegex.uuid);
    assert.doesNotMatch('12345', CommonRegex.uuid);
  }
}
