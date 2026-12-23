import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { PostgresPlatform, postgresPlatform } from './postgresPlatform.ts';
import { ProjectPersistenceService } from './projectPersistenceService.ts';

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
      CREATE TABLE anny_projects (
        project_id VARCHAR(128) PRIMARY KEY,
        owner_user_id VARCHAR(160) NOT NULL,
        session_id VARCHAR(160),
        name VARCHAR(160) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        project_type VARCHAR(64) NOT NULL DEFAULT 'website',
        category VARCHAR(64) NOT NULL DEFAULT 'Website',
        model VARCHAR(64) NOT NULL DEFAULT 'Akinwumi Core',
        status VARCHAR(32) NOT NULL DEFAULT 'Active',
        version INTEGER NOT NULL DEFAULT 1,
        build_status VARCHAR(32) NOT NULL DEFAULT 'IDLE',
        preview_status VARCHAR(32) NOT NULL DEFAULT 'STOPPED',
        files JSONB NOT NULL DEFAULT '{}'::jsonb,
        manifest JSONB,
        build_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
        last_error TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE anny_preview_sessions (
        preview_id VARCHAR(80) PRIMARY KEY,
        project_id VARCHAR(128) NOT NULL UNIQUE,
        owner_user_id VARCHAR(160) NOT NULL,
        name VARCHAR(160) NOT NULL,
        version INTEGER NOT NULL,
        status VARCHAR(20) NOT NULL,
        runtime_mode VARCHAR(80) NOT NULL,
        entry_file VARCHAR(260) NOT NULL,
        last_error TEXT,
        started_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        capability_expires_at TIMESTAMPTZ NOT NULL,
        capability_revoked_at TIMESTAMPTZ
      );
      CREATE TABLE transaction_probe (
        id VARCHAR(80) PRIMARY KEY
      );
    `);

    const platform = Object.create(PostgresPlatform.prototype) as any;
    platform.pool = scopedPool;
    platform.inMemoryTables = new Map();
    platform.logAudit = async () => ({});

    const authNow = Date.now();
    const oldRefreshHash = 'a'.repeat(64);
    const oldTokenHash = 'b'.repeat(64);
    const replacementRefreshHash = 'c'.repeat(64);
    const replacementTokenHash = 'd'.repeat(64);
    await platform.storeAuthSession({
      tokenHash: oldTokenHash,
      refreshTokenHash: oldRefreshHash,
      userId: 'tenant-a',
      username: 'tenant-a@example.test',
      role: 'STANDARD',
      accessExpiresAt: authNow + 60_000,
      refreshExpiresAt: authNow + 3_600_000
    });
    const rejectedRotation = await platform.rotateAuthSession(oldRefreshHash, {
      tokenHash: replacementTokenHash,
      refreshTokenHash: replacementRefreshHash,
      userId: 'tenant-b',
      username: 'tenant-b@example.test',
      role: 'STANDARD',
      accessExpiresAt: authNow + 60_000,
      refreshExpiresAt: authNow + 3_600_000
    });
    assert.equal(rejectedRotation, false);
    assert.ok(await platform.findAuthSessionByRefreshHash(oldRefreshHash), 'mismatched rotation must roll back the old credential revocation');
    assert.equal(await platform.findAuthSessionByRefreshHash(replacementRefreshHash), null);

    const acceptedRotation = await platform.rotateAuthSession(oldRefreshHash, {
      tokenHash: replacementTokenHash,
      refreshTokenHash: replacementRefreshHash,
      userId: 'tenant-a',
      username: 'tenant-a@example.test',
      role: 'STANDARD',
      accessExpiresAt: authNow + 60_000,
      refreshExpiresAt: authNow + 3_600_000
    });
    assert.equal(acceptedRotation, true);
    assert.equal(await platform.findAuthSessionByRefreshHash(oldRefreshHash), null);
    assert.equal((await platform.findAuthSessionByRefreshHash(replacementRefreshHash))?.user_id, 'tenant-a');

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
    const deleteProjectId = 'delete-race-project';
    await scopedPool.query(
      'INSERT INTO anny_projects (project_id, owner_user_id, name) VALUES ($1, $2, $3)',
      [deleteProjectId, 'tenant-a', 'Tenant A project']
    );
    let simulateOwnerChange = true;
    const deleteStore = Object.create(ProjectPersistenceService.prototype) as any;
    deleteStore.pool = {
      query: async (sql: string, params: any[] = []) => {
        if (/DELETE FROM anny_projects/.test(sql) && simulateOwnerChange) {
          simulateOwnerChange = false;
          await scopedPool.query(
            'UPDATE anny_projects SET owner_user_id = $2 WHERE project_id = $1',
            [params[0], 'tenant-b']
          );
        }
        return scopedPool.query(sql, params);
      }
    };
    deleteStore.pgSchemaReady = true;
    deleteStore.records = new Map();
    deleteStore.deletedProjectIds = new Set();
    deleteStore.previewSessions = new Map();
    deleteStore.projectWriteLocks = new Map();
    deleteStore.saveToDisk = () => true;

    assert.equal(await deleteStore.deleteProject(deleteProjectId, 'tenant-a', false), false);
    const afterRace = await scopedPool.query(
      'SELECT owner_user_id FROM anny_projects WHERE project_id = $1',
      [deleteProjectId]
    );
    assert.equal(afterRace.rows[0]?.owner_user_id, 'tenant-b');
    assert.equal(deleteStore.deletedProjectIds.has(deleteProjectId), false);

    assert.equal(await deleteStore.deleteProject(deleteProjectId, 'tenant-b', false), true);
    const afterOwnerDelete = await scopedPool.query(
      'SELECT project_id FROM anny_projects WHERE project_id = $1',
      [deleteProjectId]
    );
    assert.equal(afterOwnerDelete.rows.length, 0);

    const previewId = 'prev_0123456789abcdef01234567';
    await scopedPool.query(
      `INSERT INTO anny_preview_sessions
        (preview_id, project_id, owner_user_id, name, version, status, runtime_mode, entry_file, started_at, updated_at, capability_expires_at, capability_revoked_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),NOW(),NOW() + INTERVAL '24 hours',NULL)`,
      [previewId, 'project-a', 'tenant-a', 'Tenant A preview', 1, 'RUNNING', 'ISOLATED_OPQ_ORIGIN_SANDBOX', '/src/App.tsx']
    );
    const projectStore = Object.create(ProjectPersistenceService.prototype) as any;
    projectStore.pool = scopedPool;
    projectStore.pgSchemaReady = true;
    projectStore.previewSessions = new Map();
    projectStore.records = new Map();

    assert.equal(await projectStore.getPreviewSessionByIdForOwner(previewId, 'tenant-b'), null);
    assert.equal((await projectStore.getPreviewSessionByIdForOwner(previewId, 'tenant-a'))?.ownerUserId, 'tenant-a');
    assert.equal(await projectStore.getPreviewSessionByProjectIdForOwner('project-a', 'tenant-b'), null);
    assert.equal((await projectStore.getPreviewSessionByProjectIdForOwner('project-a', 'tenant-a'))?.previewId, previewId);
    await assert.rejects(
      () => projectStore.getPreviewSessionByIdForAdmin(previewId, false),
      /FORBIDDEN_ADMIN_SCOPE/
    );
    assert.equal((await projectStore.getPreviewSessionByIdForAdmin(previewId, true))?.ownerUserId, 'tenant-a');

    projectStore.projectWriteLocks = new Map();
    projectStore.getProjectById = async () => ({ projectId: 'project-a', ownerUserId: 'tenant-a', name: 'Tenant A preview' });
    const originalPreview = await projectStore.getPreviewSessionByIdForOwner(previewId, 'tenant-a');
    const stoppedAt = new Date(Date.parse(originalPreview.updatedAt) + 1000).toISOString();
    await projectStore.compareAndSetPreviewSession({
      ...originalPreview,
      status: 'STOPPED',
      updatedAt: stoppedAt,
      capabilityRevokedAt: stoppedAt
    }, originalPreview.updatedAt);
    await assert.rejects(
      () => projectStore.compareAndSetPreviewSession({
        ...originalPreview,
        status: 'RUNNING',
        updatedAt: new Date(Date.parse(stoppedAt) + 1000).toISOString(),
        capabilityRevokedAt: null
      }, originalPreview.updatedAt),
      /PREVIEW_SESSION_CONCURRENT_MODIFICATION/
    );
    assert.equal((await projectStore.getPreviewSessionByIdForOwner(previewId, 'tenant-a'))?.status, 'STOPPED');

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

test('live PostgreSQL isolates overlapping transactions on separate connections', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const adminPool = new Pool({ connectionString: process.env.DATABASE_URL });
  const schema = `akinwumi_concurrency_${randomUUID().replace(/-/g, '')}`;
  let scopedPool: any;
  try {
    await adminPool.query(`CREATE SCHEMA "${schema}"`);
    scopedPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      options: `-c search_path=${schema}`,
      max: 4
    });
    await scopedPool.query('CREATE TABLE transaction_probe (id VARCHAR(80) PRIMARY KEY)');
    const platform = Object.create(PostgresPlatform.prototype) as any;
    platform.pool = scopedPool;
    platform.inMemoryTables = new Map();
    platform.logAudit = async () => ({});

    let firstTransactionPid = 0;
    let signalFirstStarted!: () => void;
    const firstStarted = new Promise<void>(resolve => { signalFirstStarted = resolve; });
    let releaseFirst!: () => void;
    const holdFirst = new Promise<void>(resolve => { releaseFirst = resolve; });

    const firstTransaction = platform.transaction(async (transaction: any) => {
      firstTransactionPid = Number((await transaction.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      await transaction.query('INSERT INTO transaction_probe (id) VALUES ($1)', ['rolled-back']);
      signalFirstStarted();
      await holdFirst;
      throw new Error('CONCURRENT_ROLLBACK_EXPECTED');
    });

    await firstStarted;
    assert.equal(
      Number((await scopedPool.query('SELECT COUNT(*) AS count FROM transaction_probe')).rows[0].count),
      0,
      'uncommitted data must not be visible outside its transaction'
    );

    const secondPid = await platform.transaction(async (transaction: any) => {
      const pid = Number((await transaction.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      await transaction.query('INSERT INTO transaction_probe (id) VALUES ($1)', ['committed']);
      return pid;
    });
    assert.notEqual(secondPid, firstTransactionPid, 'overlapping transactions must hold distinct PostgreSQL connections');

    releaseFirst();
    await assert.rejects(() => firstTransaction, /CONCURRENT_ROLLBACK_EXPECTED/);

    const rows = await scopedPool.query('SELECT id FROM transaction_probe ORDER BY id');
    assert.deepEqual(rows.rows.map((row: any) => row.id), ['committed']);
  } finally {
    if (scopedPool) await scopedPool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await adminPool.end();
  }
});

test('live PostgreSQL migrates legacy preview capability expiry and stopped-session revocation', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const adminPool = new Pool({ connectionString: process.env.DATABASE_URL });
  const schema = `akinwumi_preview_migration_${randomUUID().replace(/-/g, '')}`;
  let scopedPool: any;
  try {
    await adminPool.query(`CREATE SCHEMA "${schema}"`);
    scopedPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      options: `-c search_path=${schema}`
    });
    await scopedPool.query(`
      CREATE TABLE anny_preview_sessions (
        preview_id VARCHAR(80) PRIMARY KEY,
        project_id VARCHAR(128) NOT NULL UNIQUE,
        owner_user_id VARCHAR(160) NOT NULL,
        name VARCHAR(160) NOT NULL,
        version INTEGER NOT NULL,
        status VARCHAR(32) NOT NULL,
        runtime_mode VARCHAR(64) NOT NULL,
        entry_file VARCHAR(260) NOT NULL,
        last_error TEXT,
        started_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );
      INSERT INTO anny_preview_sessions
        (preview_id, project_id, owner_user_id, name, version, status, runtime_mode, entry_file, started_at, updated_at)
      VALUES
        ('prev_aaaaaaaaaaaaaaaa', 'legacy-active', 'tenant-a', 'Legacy active', 1, 'RUNNING', 'ISOLATED_OPQ_ORIGIN_SANDBOX', '/src/App.tsx', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours'),
        ('prev_bbbbbbbbbbbbbbbb', 'legacy-stopped', 'tenant-a', 'Legacy stopped', 1, 'STOPPED', 'ISOLATED_OPQ_ORIGIN_SANDBOX', '/src/App.tsx', NOW() - INTERVAL '3 days', NOW() - INTERVAL '3 days');
    `);
    const projectStore = Object.create(ProjectPersistenceService.prototype) as any;
    projectStore.pool = scopedPool;
    projectStore.pgSchemaReady = false;
    projectStore.previewSessions = new Map();
    projectStore.records = new Map();
    assert.equal(await projectStore.ensurePgSchema(), true);

    const rows = await scopedPool.query(
      'SELECT preview_id, status, capability_expires_at, capability_revoked_at FROM anny_preview_sessions ORDER BY preview_id'
    );
    assert.equal(rows.rows.length, 2);
    const active = rows.rows[0];
    const stopped = rows.rows[1];
    assert.equal(active.status, 'RUNNING');
    assert.equal(active.capability_revoked_at, null);
    assert.ok(Math.abs(Date.parse(active.capability_expires_at) - (Date.now() - 2 * 60 * 60 * 1000 + 24 * 60 * 60 * 1000)) < 60_000);
    assert.equal(stopped.status, 'STOPPED');
    assert.ok(stopped.capability_revoked_at);
    assert.ok(stopped.capability_expires_at);

    await scopedPool.query(
      "INSERT INTO anny_projects (project_id, owner_user_id, name) VALUES ($1, $2, $3)",
      ['new-preview-project', 'tenant-a', 'New preview project']
    );
    projectStore.deletedProjectIds = new Set();
    projectStore.projectWriteLocks = new Map();
    const newExpiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await projectStore.upsertPreviewSession({
      previewId: 'prev_cccccccccccccccc',
      projectId: 'new-preview-project',
      ownerUserId: 'tenant-a',
      name: 'New preview project',
      version: 1,
      status: 'RUNNING',
      runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX',
      entryFile: '/src/App.tsx',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      capabilityExpiresAt: newExpiry,
      capabilityRevokedAt: null
    });
    const persistedCapability = await scopedPool.query(
      'SELECT capability_expires_at, capability_revoked_at FROM anny_preview_sessions WHERE preview_id = $1',
      ['prev_cccccccccccccccc']
    );
    assert.equal(new Date(persistedCapability.rows[0].capability_expires_at).toISOString(), newExpiry);
    assert.equal(persistedCapability.rows[0].capability_revoked_at, null);
  } finally {
    if (scopedPool) await scopedPool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await adminPool.end();
  }
});
