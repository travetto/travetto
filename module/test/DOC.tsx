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
      Tests use {d.library('Node')}'s built-in {d.library('NodeAssert')} library directly without AST transformations. Prefer explicit
      methods such as {d.method('assert.strictEqual')}, {d.method('assert.notStrictEqual')}, {d.method('assert.deepStrictEqual')},{' '}
      {d.method('assert.notDeepStrictEqual')}, {d.method('assert.match')}, and {d.method('assert.ok')}.
      <c.Code title="Example assertion for deep comparison" src="@travetto-doc/test/src/assert-example.ts" />
      In addition to the standard equality and truthiness checks, {d.library('NodeAssert')} provides support for throwing/rejecting errors
      (or the inverse). This is useful for testing error states or ensuring errors do not occur.
      <c.SubSection title="Throws">
        {d.method('throws')}/{d.method('doesNotThrow')} is for catching synchronous rejections
        <c.Code title="Throws vs Does Not Throw" src="doc/throws.ts" />
      </c.SubSection>
      <c.SubSection title="Rejects">
        {d.method('rejects')}/{d.method('doesNotReject')} is for catching asynchronous rejections
        <c.Code title="Rejects vs Does Not Reject" src="doc/rejects.ts" />
      </c.SubSection>
      <c.SubSection title="Error Matching">
        Additionally, the {d.method('throws')}/{d.method('rejects')} assertions take in a secondary parameter to allow for specification of
        the type of error expected. This can be:
        <ul>
          <li>A regular expression to match against the error's message</li>
          <li>A class to ensure the returned error is an instance of the class passed in</li>
          <li>A function to allow for whatever custom verification of the error is needed</li>
        </ul>
        <c.Code title="Example of different Error matching paradigms" src="doc/error-types.ts" />
      </c.SubSection>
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
