/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';

import { SkipIf, SkipUnless } from './src/decorator/common.ts';
import { Suite } from './src/decorator/suite.ts';
import { ShouldThrow, Test, Timeout } from './src/decorator/test.ts';
import { TestCommand } from './support/cli.test.ts';

export const text = (
  <>
    <c.StdHeader />
    This module provides unit testing functionality that integrates with the framework. It is a declarative framework, using decorators to
    define tests and suites. The test produces results in the following formats:
    <ul>
      <li>{d.library('TAP')}, default and human-readable</li>
      <li>{d.library('JSON')}, best for integrating with at a code level</li>
      <li>{d.library('XUnit')}, standard format for CI/CD systems e.g. Jenkins, Bamboo, etc.</li>
    </ul>
    <c.Note>
      All tests should be under the {d.path('**/*')} folders. The pattern for tests is defined as as a standard glob using{' '}
      {d.library('Node')}'s built in globbing support.
    </c.Note>
    <c.Section title="Definition">
      A test suite is a collection of individual tests. All test suites are classes with the {Suite} decorator. Tests are defined as methods
      on the suite class, using the {Test} decorator. All tests intrinsically support {d.input('async')}/{d.input('await')}. <br />A simple
      example would be:
      <c.Code title="Example Test Suite" src="doc/example.ts" />
      <c.SubSection title="Test Configuration">
        Test execution can be customized using additional decorators on individual test methods or suites:
        <ul>
          <li>
            {SkipIf} allows conditionally skipping tests or suites. It accepts a predicate function that receives the suite instance and
            returns a boolean (or a Promise resolving to a boolean).
          </li>
          <li>{SkipUnless} allows conditionally skipping tests or suites unless a predicate function resolves to true.</li>
          <li>{Timeout} specifies a custom execution timeout in milliseconds for the test.</li>
          <li>{ShouldThrow} asserts that the test must throw an expected error, failing if no error is thrown.</li>
        </ul>
        <c.Code title="Configured Test Execution" src="doc/configuration.ts" />
      </c.SubSection>
    </c.Section>
    <c.Section title="Assertions">
      Tests should import {d.method('assert')} from {d.module('Test')}, which wraps selected {d.library('NodeAssert')} methods (such as{' '}
      {d.method('ok')}, {d.method('strictEqual')}, {d.method('deepStrictEqual')}, {d.method('throws')}, {d.method('rejects')}, and{' '}
      {d.method('match')}) with TAP assertion capture and adds Travetto helpers ({d.method('exists')}, {d.method('notOk')},{' '}
      {d.method('hasProperty')}, {d.method('doesNotHaveProperty')}, {d.method('instanceOf')}, {d.method('includes')},{' '}
      {d.method('doesNotInclude')}, {d.method('startsWith')}, {d.method('doesNotStartWith')}, {d.method('endsWith')},{' '}
      {d.method('doesNotEndWith')}, {d.method('anySatisfy')}, {d.method('doesNotSatisfyAny')}, {d.method('allSatisfy')},{' '}
      {d.method('doesNotSatisfyAll')}, {d.method('hasSize')}, {d.method('isEmpty')}, {d.method('isNotEmpty')},{' '}
      {d.method('greaterThan')}, {d.method('lessThan')},{' '}
      {d.method('greaterThanOrEqual')}, {d.method('lessThanOrEqual')}, {d.method('inRange')}, and {d.method('typeOf')}). When using{' '}
      {d.module('Lint')}, the {d.input('travetto/prefer-explicit-assert')} rule encourages explicit
      methods over raw {d.method('assert()')} / {d.method('assert.ok()')} calls where an equivalent exists.
    </c.Section>
    <c.Section title="Running Tests">
      To run the tests you can either call the {d.module('Cli')} by invoking
      <c.CliHelpSection commandClass={TestCommand}>
        <c.CliHelpExecution commandClass={TestCommand} />
        The regexes are the patterns of tests you want to run, and all tests must be found under the {d.path('test/')} folder.
        <c.SubSection title="Travetto Plugin">
          The {d.library('TravettoPlugin')} also supports test running, which will provide even more functionality for real-time testing and
          debugging.
        </c.SubSection>
      </c.CliHelpSection>
    </c.Section>
    <c.Section title="Additional Considerations">
      During the test execution, a few things additionally happen that should be helpful. The primary addition, is that all console output
      is captured, and will be exposed in the test output. This allows for investigation at a later point in time by analyzing the output.{' '}
      <br />
      Like output, all promises are also intercepted. This allows the code to ensure that all promises have been resolved before completing
      the test. Any uncompleted promises will automatically trigger an error state and fail the test.
    </c.Section>
  </>
);
