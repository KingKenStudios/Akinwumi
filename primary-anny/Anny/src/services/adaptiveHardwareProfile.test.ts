import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildAdaptiveHardwareProfile,
  estimateLocalModelRamGb,
  filterLocalModelsByBudget,
} from './adaptiveHardwareProfile';

test('16 GB laptop profile uses available RAM, not total RAM alone', () => {
  const profile = buildAdaptiveHardwareProfile({
    totalRamGb: 16,
    availableRamGb: 12,
    logicalCores: 8,
  });
  assert.equal(profile.tier, 'HIGH');
  assert.ok(profile.usableRamBudgetGb > 8);
  assert.ok(profile.usableRamBudgetGb < 12);
});

test('busy low-memory laptop is restricted to one foreground task', () => {
  const profile = buildAdaptiveHardwareProfile({
    totalRamGb: 8,
    availableRamGb: 2.5,
    logicalCores: 4,
  });
  assert.equal(profile.maxParallelTasks, 1);
  assert.ok(profile.usableRamBudgetGb < 2);
});

test('workstation profile scales to larger local workloads', () => {
  const profile = buildAdaptiveHardwareProfile({
    totalRamGb: 64,
    availableRamGb: 56,
    logicalCores: 24,
  });
  assert.equal(profile.tier, 'ULTRA');
  assert.equal(profile.maxParallelTasks, 4);
});

test('model file size is preferred for RAM estimates', () => {
  assert.ok(estimateLocalModelRamGb({ name: 'custom-model', size: 5 * 1024 ** 3 }) > 7);
});

test('parameter count and quantization are used when model size is absent', () => {
  const q4 = estimateLocalModelRamGb({
    name: 'qwen:7b',
    details: { parameter_size: '7B', quantization_level: 'Q4_K_M' },
  });
  const q8 = estimateLocalModelRamGb({
    name: 'qwen:7b',
    details: { parameter_size: '7B', quantization_level: 'Q8_0' },
  });
  assert.ok(q8 > q4);
});

test('model routing excludes installed models that exceed current safe RAM', () => {
  const models = [
    { name: 'tiny:1b', details: { parameter_size: '1B', quantization_level: 'Q4_K_M' } },
    { name: 'mid:7b', details: { parameter_size: '7B', quantization_level: 'Q4_K_M' } },
    { name: 'large:14b', details: { parameter_size: '14B', quantization_level: 'Q4_K_M' } },
  ];
  const low = filterLocalModelsByBudget(models, 4);
  const high = filterLocalModelsByBudget(models, 16);
  assert.deepEqual(low.map(model => model.name), ['tiny:1b']);
  assert.deepEqual(high.map(model => model.name), ['tiny:1b', 'mid:7b', 'large:14b']);
});

test('unknown model size is treated conservatively', () => {
  assert.equal(estimateLocalModelRamGb({ name: 'unknown-local-model' }), 8);
});
