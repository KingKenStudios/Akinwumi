import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryEngine } from './memoryEngine';
import { qdrantPlatform } from '../services/qdrantPlatform';

test('memory tiers stay isolated when authenticated identity changes', () => {
  let activeUid: string | null = 'tenant-a';
  const memory = new MemoryEngine(() => activeUid);

  memory.setFact('role', 'Tenant A fact');
  memory.setPreference('theme', 'dark');
  memory.addNegativeConstraint('never share tenant A data');
  memory.recordDecision('decision-1', 'Tenant A decision', 'Tenant A reason');
  memory.recordExperienceRecord('experience-1', { owner: 'tenant-a' });
  memory.recordFailure('failure-1', 'Tenant A error', 'Tenant A cause');
  memory.recordSuccess('success-1', 'Tenant A pattern', 0.9);
  memory.recordProcedure('procedure-1', ['Tenant A step']);
  memory.setEnvironmentInfo('environment-1', { owner: 'tenant-a' });
  memory.setWorkingMemory('working-1', 'Tenant A working state');
  memory.setShortTerm('session-1', 'Tenant A session state');
  memory.setProjectMemory('project-1', 'Tenant A project state');
  memory.setLongTerm('long-1', 'Tenant A long-term state');

  activeUid = 'tenant-b';
  assert.equal(memory.getFact('role'), undefined);
  assert.equal(memory.getPreference('theme'), undefined);
  assert.deepEqual(memory.getNegativeMemory(), []);
  assert.deepEqual(memory.getDecisionMemory(), []);
  assert.deepEqual(memory.getExperienceRecords(), []);
  assert.deepEqual(memory.getFailureMemory(), []);
  assert.deepEqual(memory.getSuccessMemory(), []);
  assert.deepEqual(memory.getAllProcedures(), []);
  assert.equal(memory.getEnvironmentInfo('environment-1'), undefined);
  assert.equal(memory.getWorkingMemory('working-1'), undefined);
  assert.equal(memory.getShortTerm('session-1'), undefined);
  assert.equal(memory.getProjectMemory('project-1'), undefined);
  assert.equal(memory.getLongTerm('long-1'), undefined);

  memory.setFact('role', 'Tenant B fact');
  memory.setWorkingMemory('working-1', 'Tenant B working state');

  activeUid = 'tenant-a';
  assert.equal(memory.getFact('role'), 'Tenant A fact');
  assert.equal(memory.getPreference('theme'), 'dark');
  assert.deepEqual(memory.getNegativeMemory(), ['never share tenant a data']);
  assert.equal(memory.getDecisionMemory()[0]?.decision, 'Tenant A decision');
  assert.deepEqual(memory.getExperienceRecords(), [{ owner: 'tenant-a' }]);
  assert.equal(memory.getFailureMemory()[0]?.error, 'Tenant A error');
  assert.equal(memory.getSuccessMemory()[0]?.pattern, 'Tenant A pattern');
  assert.equal(memory.getProcedure('procedure-1')?.steps[0], 'Tenant A step');
  assert.deepEqual(memory.getEnvironmentInfo('environment-1'), { owner: 'tenant-a' });
  assert.equal(memory.getWorkingMemory('working-1'), 'Tenant A working state');
  assert.equal(memory.getShortTerm('session-1'), 'Tenant A session state');
  assert.equal(memory.getProjectMemory('project-1'), 'Tenant A project state');
  assert.equal(memory.getLongTerm('long-1'), 'Tenant A long-term state');

  activeUid = 'tenant-b';
  assert.equal(memory.getFact('role'), 'Tenant B fact');
  assert.equal(memory.getWorkingMemory('working-1'), 'Tenant B working state');
});

test('unauthenticated memory uses an isolated per-instance local scope', () => {
  const first = new MemoryEngine(() => null);
  const second = new MemoryEngine(() => null);

  first.setFact('local-key', 'first instance only');
  assert.equal(second.getFact('local-key'), undefined);
  assert.equal(first.getFact('local-key'), 'first instance only');
});


test('an in-flight knowledge ingestion stays in the tenant scope that started it', async () => {
  let activeUid: string | null = 'tenant-a';
  const memory = new MemoryEngine(() => activeUid);
  const originalUpsert = qdrantPlatform.upsertDocument;
  const originalPutKeywordChunk = qdrantPlatform.putKeywordChunk;
  let markStarted!: () => void;
  let releaseUpsert!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  const gate = new Promise<void>(resolve => { releaseUpsert = resolve; });

  qdrantPlatform.upsertDocument = async () => {
    markStarted();
    await gate;
    return {} as any;
  };
  qdrantPlatform.putKeywordChunk = async () => true;

  try {
    const ingestion = memory.ingestDocument(
      'Tenant A document',
      'tenant scoped content that must remain with the initiating account',
      'knowledge_base',
      'tenant-a'
    );
    await started;
    activeUid = 'tenant-b';
    releaseUpsert();
    await ingestion;

    assert.equal(memory.getSummaryStats().keywordIndexChunks, 0);
    activeUid = 'tenant-a';
    assert.equal(memory.getSummaryStats().keywordIndexChunks, 1);
  } finally {
    qdrantPlatform.upsertDocument = originalUpsert;
    qdrantPlatform.putKeywordChunk = originalPutKeywordChunk;
  }
});
