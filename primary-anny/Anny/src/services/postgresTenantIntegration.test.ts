import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { PostgresPlatform, postgresPlatform } from './postgresPlatform.ts';

const require = createRequire(import.meta.url);
const { Pool } = require('pg') as { Pool: new (options: Record<string, unknown>) => any };

after(async () => {
  const singletonPool = (postgresPlatform as any).pool;
  if (singletonPool) await singletonPool.end();
});

test('live PostgreSQL enforces tenant predicates and transaction commit/rollback', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const adminPool = new Pool({ connectionString: process.env.DATABASE_URL });
  const schema = `akinwumi_it_${randomUUID().replace(/-/g, '')}`;
  let scopedPool: any;
  try {
    await adminPool.query(`CREATE SCHEMA "${schema}"`);
    scopedPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      options: `-c search_path=${schema}`
    });
    await scopedPool.query(`
      CREATE TABLE memory_items (
        id VARCHAR(100) PRIMARY KEY,
        owner_user_id VARCHAR(160) NOT NULL,
        session_id VARCHAR(160),
        project_id VARCHAR(160),
        scope VARCHAR(20) NOT NULL,
        type VARCHAR(50),
        content TEXT,
        topic VARCHAR(180),
        importance DOUBLE PRECISION DEFAULT 0.5,
        source VARCHAR(50) DEFAULT 'system',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE studio_records (
        id VARCHAR(100) PRIMARY KEY,
        owner_user_id VARCHAR(160) NOT NULL,
        kind VARCHAR(40) NOT NULL,
        title VARCHAR(160) NOT NULL,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE transaction_probe (
        id VARCHAR(80) PRIMARY KEY
      );
    `);

    const platform = Object.create(PostgresPlatform.prototype) as any;
    platform.pool = scopedPool;
    platform.inMemoryTables = new Map();
    platform.logAudit = async () => ({});

    const memoryA = await platform.insert('memory_items', {
      owner_user_id: 'tenant-a', session_id: 's-a', project_id: 'p-a',
      scope: 'private', type: 'preference', content: 'tenant A only',
      importance: 0.9, source: 'test'
    });
    const memoryB = await platform.insert('memory_items', {
      owner_user_id: 'tenant-b', session_id: 's-b', project_id: 'p-b',
      scope: 'private', type: 'preference', content: 'tenant B only',
      importance: 0.9, source: 'test'
    });

    assert.equal((await platform.findByIdForOwner('memory_items', memoryA.id, 'tenant-b', 'private')), null);
    assert.equal((await platform.findByIdForOwner('memory_items', memoryA.id, 'tenant-a', 'private'))?.content, 'tenant A only');
    assert.deepEqual((await platform.listForOwner('memory_items', 'tenant-a', { scope: 'private' })).map((row: any) => row.id), [memoryA.id]);
    assert.equal(await platform.deleteForOwner('memory_items', memoryA.id, 'tenant-b', 'private'), false);
    assert.equal(await platform.deleteForOwner('memory_items', memoryA.id, 'tenant-a', 'private'), true);
    assert.equal((await platform.findByIdForOwner('memory_items', memoryB.id, 'tenant-b', 'private'))?.content, 'tenant B only');

    const studioA = await platform.insert('studio_records', {
      ownerUserId: 'tenant-a', kind: 'architecture', title: 'A private record', payload: { owner: 'a' }
    });
    await platform.insert('studio_records', {
      ownerUserId: 'tenant-b', kind: 'architecture', title: 'B private record', payload: { owner: 'b' }
    });
    assert.deepEqual((await platform.listForOwner('studio_records', 'tenant-a')).map((row: any) => row.id), [studioA.id]);
    await assert.rejects(() => platform.listAllForAdmin('studio_records', false), /FORBIDDEN_ADMIN_SCOPE/);
    assert.equal((await platform.listAllForAdmin('studio_records', true)).length, 2);

    await assert.rejects(
      () => platform.transaction(async (transaction: any) => {
        await transaction.query('INSERT INTO transaction_probe (id) VALUES ($1)', ['rollback-row']);
        throw new Error('ROLLBACK_EXPECTED');
      }),
      /ROLLBACK_EXPECTED/
    );
    assert.equal(Number((await scopedPool.query('SELECT COUNT(*) AS count FROM transaction_probe')).rows[0].count), 0);

    await platform.transaction(async (transaction: any) => {
      await transaction.query('INSERT INTO transaction_probe (id) VALUES ($1)', ['commit-row']);
    });
    assert.equal(Number((await scopedPool.query('SELECT COUNT(*) AS count FROM transaction_probe')).rows[0].count), 1);
  } finally {
    if (scopedPool) await scopedPool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await adminPool.end();
  }
});
