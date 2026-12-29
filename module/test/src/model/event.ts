import type { UnknownRecord } from '@travetto/runtime';

import type { SuiteConfig, SuiteResult } from './suite.ts';
import type { Assertion, TestConfig, TestResult } from './test.ts';

/**
 * Targets
 */
export type EventEntity = 'test' | 'suite' | 'assertion';

/**
 * Phases
 */
export type EventPhase = 'before' | 'after';

type EventTpl<T extends EventEntity, P extends EventPhase, V extends {}> = { type: T; phase: P; metadata?: UnknownRecord } & V;

export type TestRemoveEvent = {
  type: 'removeTest';
  import: string;
  className?: string;
  methodName?: string;
  metadata?: UnknownRecord;
};

/**
 * Different test event shapes
 */
export type TestEvent =
  | EventTpl<'assertion', 'after', { assertion: Assertion }>
  | EventTpl<'test', 'before', { test: TestConfig }>
  | EventTpl<'test', 'after', { test: TestResult }>
  | EventTpl<'suite', 'before', { suite: SuiteConfig }>
  | EventTpl<'suite', 'after', { suite: SuiteResult }>;
