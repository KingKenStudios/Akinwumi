import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_EXECUTION_MODE, resolveExecutionMode } from './executionMode';

test('offline-only is the default execution mode', () => {
  assert.equal(DEFAULT_EXECUTION_MODE, 'OFFLINE_ONLY');
  assert.equal(resolveExecutionMode(undefined), 'OFFLINE_ONLY');
  assert.equal(resolveExecutionMode(''), 'OFFLINE_ONLY');
});

test('legacy and unknown mode values fail closed to offline-only', () => {
  assert.equal(resolveExecutionMode('HYBRID_DEFAULT'), 'OFFLINE_ONLY');
  assert.equal(resolveExecutionMode('unexpected'), 'OFFLINE_ONLY');
});

test('online modes require an explicit recognized setting', () => {
  assert.equal(resolveExecutionMode('ONLINE'), 'ONLINE');
  assert.equal(resolveExecutionMode('AUTO'), 'AUTO');
  assert.equal(resolveExecutionMode('LOCAL_FIRST'), 'LOCAL_FIRST');
});
