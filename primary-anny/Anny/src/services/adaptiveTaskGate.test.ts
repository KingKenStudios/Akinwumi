import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdaptiveTaskGate } from './adaptiveTaskGate';

test('adaptive gate never exceeds a single-task device limit', async () => {
  const gate = new AdaptiveTaskGate();
  let active = 0;
  let peak = 0;
  const task = () => gate.run(1, async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active -= 1;
  });
  await Promise.all([task(), task(), task(), task()]);
  assert.equal(peak, 1);
  assert.equal(gate.activeTasks, 0);
  assert.equal(gate.queuedTasks, 0);
});

test('adaptive gate permits bounded parallelism on stronger devices', async () => {
  const gate = new AdaptiveTaskGate();
  let active = 0;
  let peak = 0;
  const task = () => gate.run(3, async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active -= 1;
  });
  await Promise.all(Array.from({ length: 8 }, task));
  assert.equal(peak, 3);
  assert.equal(gate.activeTasks, 0);
});

test('operation failures release their concurrency slot', async () => {
  const gate = new AdaptiveTaskGate();
  await assert.rejects(
    gate.run(1, async () => { throw new Error('expected test failure'); }),
    /expected test failure/
  );
  assert.equal(gate.activeTasks, 0);
  assert.equal(gate.queuedTasks, 0);
});
