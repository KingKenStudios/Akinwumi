import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ProjectPersistenceService } from './projectPersistenceService';

function createIsolatedService() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anny-project-owner-test-'));
  const service = Object.create(ProjectPersistenceService.prototype) as any;
  service.storePath = path.join(directory, 'projects.json');
  service.records = new Map();
  service.deletedProjectIds = new Set();
  service.previewSessions = new Map();
  service.pool = null;
  service.pgSchemaReady = false;
  service.projectWriteLocks = new Map();
  return {
    service: service as ProjectPersistenceService,
    directory,
    cleanup: () => fs.rmSync(directory, { recursive: true, force: true })
  };
}

test('project upsert rejects a different tenant and preserves the original owner and files', async () => {
  const fixture = createIsolatedService();
  try {
    await fixture.service.upsertProject({
      projectId: 'shared-project',
      ownerUserId: 'tenant-a',
      name: 'Tenant A project',
      files: { '/src/App.tsx': 'export default function A() { return null; }' }
    });

    await assert.rejects(
      () => fixture.service.upsertProject({
        projectId: 'shared-project',
        ownerUserId: 'tenant-b',
        name: 'Tenant B overwrite',
        files: { '/src/App.tsx': 'export default function B() { return null; }' }
      }),
      /FORBIDDEN_PROJECT_OWNERSHIP/
    );

    const saved = await fixture.service.getProjectByIdForOwner('shared-project', 'tenant-a');
    assert.equal(saved?.ownerUserId, 'tenant-a');
    assert.equal(saved?.name, 'Tenant A project');
    assert.match(saved?.files['/src/App.tsx'] || '', /function A/);

    const disk = JSON.parse(fs.readFileSync(path.join(fixture.directory, 'projects.json'), 'utf8'));
    assert.equal(disk.projects[0].ownerUserId, 'tenant-a');
  } finally {
    fixture.cleanup();
  }
});

test('concurrent first writes for the same project ID cannot claim it for two tenants', async () => {
  const fixture = createIsolatedService();
  try {
    const outcomes = await Promise.allSettled([
      fixture.service.upsertProject({
        projectId: 'race-project',
        ownerUserId: 'tenant-a',
        name: 'Tenant A'
      }),
      fixture.service.upsertProject({
        projectId: 'race-project',
        ownerUserId: 'tenant-b',
        name: 'Tenant B'
      })
    ]);

    const fulfilled = outcomes.filter(result => result.status === 'fulfilled');
    const rejected = outcomes.filter(result => result.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.match(String((rejected[0] as PromiseRejectedResult).reason?.message), /FORBIDDEN_PROJECT_OWNERSHIP/);

    const saved = await fixture.service.getProjectByIdForAdmin('race-project', true);
    assert.ok(['tenant-a', 'tenant-b'].includes(saved?.ownerUserId || ''));
    const disk = JSON.parse(fs.readFileSync(path.join(fixture.directory, 'projects.json'), 'utf8'));
    assert.equal(disk.projects.length, 1);
    assert.equal(disk.projects[0].ownerUserId, saved?.ownerUserId);
  } finally {
    fixture.cleanup();
  }
});

test('verified administrator can update a project without changing its tenant owner', async () => {
  const fixture = createIsolatedService();
  try {
    await fixture.service.upsertProject({
      projectId: 'admin-project',
      ownerUserId: 'tenant-a',
      files: { '/README.md': 'original' }
    });
    const updated = await fixture.service.upsertProject({
      projectId: 'admin-project',
      ownerUserId: 'administrator',
      isAdmin: true,
      files: { '/README.md': 'admin-maintained' },
      bumpVersion: true
    });

    assert.equal(updated.ownerUserId, 'tenant-a');
    assert.equal(updated.files['/README.md'], 'admin-maintained');
    assert.equal(updated.version, 2);
  } finally {
    fixture.cleanup();
  }
});


class FakeProjectPool {
  rows = new Map<string, any>();

  async query(sql: string, params: any[] = []): Promise<any> {
    if (/CREATE TABLE IF NOT EXISTS anny_projects/.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/SELECT \* FROM anny_projects/.test(sql)) {
      if (/WHERE project_id = \$1/.test(sql)) {
        const row = this.rows.get(params[0]);
        const ownerMatches = !/AND owner_user_id = \$2/.test(sql) || row?.owner_user_id === params[1];
        const found = row && ownerMatches ? [{ ...row }] : [];
        return { rows: found, rowCount: found.length };
      }
      const rows = [...this.rows.values()].filter(row =>
        !/WHERE owner_user_id = \$1/.test(sql) || row.owner_user_id === params[0]
      );
      return { rows: rows.map(row => ({ ...row })), rowCount: rows.length };
    }
    if (/DELETE FROM anny_projects/.test(sql)) {
      const [projectId, ownerUserId] = params;
      const row = this.rows.get(projectId);
      const ownerScoped = /AND owner_user_id = \$2/.test(sql);
      if (!row || (ownerScoped && row.owner_user_id !== ownerUserId)) {
        return { rows: [], rowCount: 0 };
      }
      this.rows.delete(projectId);
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO anny_projects/.test(sql)) {
      const [projectId, ownerUserId, sessionId, name, description, projectType, category,
        model, status, version, buildStatus, previewStatus, files, manifest, buildLogs,
        lastError, createdAt, updatedAt, isAdmin] = params;
      const existing = this.rows.get(projectId);
      if (existing && existing.owner_user_id !== ownerUserId && !isAdmin) {
        return { rows: [], rowCount: 0 };
      }
      this.rows.set(projectId, {
        project_id: projectId,
        owner_user_id: existing?.owner_user_id || ownerUserId,
        session_id: sessionId,
        name,
        description,
        project_type: projectType,
        category,
        model,
        status,
        version,
        build_status: buildStatus,
        preview_status: previewStatus,
        files: JSON.parse(files),
        manifest: manifest ? JSON.parse(manifest) : null,
        build_logs: JSON.parse(buildLogs),
        last_error: lastError,
        created_at: createdAt,
        updated_at: updatedAt
      });
      return { rows: [{ project_id: projectId }], rowCount: 1 };
    }
    throw new Error('Unexpected SQL in fake project pool');
  }
}

test('PostgreSQL owner predicate blocks cross-process first-write races', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anny-project-pg-race-'));
  const pool = new FakeProjectPool();
  const createService = (fileName: string) => {
    const service = Object.create(ProjectPersistenceService.prototype) as any;
    service.storePath = path.join(directory, fileName);
    service.records = new Map();
    service.deletedProjectIds = new Set();
    service.previewSessions = new Map();
    service.pool = pool;
    service.pgSchemaReady = false;
    service.projectWriteLocks = new Map();
    return service as ProjectPersistenceService;
  };
  const instanceA = createService('a.json');
  const instanceB = createService('b.json');

  try {
    const results = await Promise.allSettled([
      instanceA.upsertProject({ projectId: 'database-race', ownerUserId: 'tenant-a', name: 'A' }),
      instanceB.upsertProject({ projectId: 'database-race', ownerUserId: 'tenant-b', name: 'B' })
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter(result => result.status === 'rejected').length, 1);
    assert.equal(pool.rows.get('database-race')?.owner_user_id,
      (results.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<any>).value.ownerUserId);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test('PostgreSQL project deletion rechecks owner in the DELETE statement to block ownership races', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anny-project-delete-owner-'));
  const pool = new FakeProjectPool();
  pool.rows.set('delete-race-project', {
    project_id: 'delete-race-project',
    owner_user_id: 'tenant-a',
    session_id: null,
    name: 'Tenant A project',
    description: '',
    project_type: 'website',
    category: 'Website',
    model: 'Akinwumi Core',
    status: 'Active',
    version: 1,
    build_status: 'READY',
    preview_status: 'STOPPED',
    files: {},
    manifest: null,
    build_logs: [],
    last_error: null,
    created_at: '2026-12-22T00:00:00.000Z',
    updated_at: '2026-12-22T00:00:00.000Z'
  });
  const originalQuery = pool.query.bind(pool);
  let simulateOwnershipRace = true;
  let firstDeleteSql = '';
  pool.query = async (sql: string, params: any[] = []) => {
    if (/DELETE FROM anny_projects/.test(sql) && simulateOwnershipRace) {
      simulateOwnershipRace = false;
      firstDeleteSql = sql;
      // Model the database's atomic owner predicate after a concurrent ownership change.
      const row = pool.rows.get(params[0]);
      if (row) row.owner_user_id = 'tenant-b';
      assert.match(sql, /AND owner_user_id = \$2/);
      return { rows: [], rowCount: 0 };
    }
    return originalQuery(sql, params);
  };
  const service = Object.create(ProjectPersistenceService.prototype) as any;
  service.storePath = path.join(directory, 'projects.json');
  service.records = new Map();
  service.deletedProjectIds = new Set();
  service.previewSessions = new Map();
  service.pool = pool;
  service.pgSchemaReady = true;
  service.projectWriteLocks = new Map();

  try {
    assert.equal(await service.deleteProject('delete-race-project', 'tenant-a', false), false);
    assert.match(firstDeleteSql, /AND owner_user_id = \$2/);
    assert.equal(pool.rows.get('delete-race-project')?.owner_user_id, 'tenant-b');
    assert.equal(service.deletedProjectIds.has('delete-race-project'), false);
    assert.equal(service.records.get('delete-race-project')?.ownerUserId, 'tenant-b');

    assert.equal(await service.deleteProject('delete-race-project', 'tenant-b', false), true);
    assert.equal(pool.rows.has('delete-race-project'), false);
    assert.equal(service.deletedProjectIds.has('delete-race-project'), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test('preview session metadata survives disk restoration without storing capability credentials', async () => {
  const fixture = createIsolatedService();
  try {
    await fixture.service.upsertProject({
      projectId: 'preview-project',
      ownerUserId: 'tenant-a',
      name: 'Private project'
    });
    const previewRecord = {
      previewId: 'prev_0123456789abcdef01234567',
      projectId: 'preview-project',
      ownerUserId: 'tenant-a',
      name: 'Private project',
      version: 1,
      status: 'RUNNING' as const,
      runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX' as const,
      entryFile: '/src/App.tsx',
      lastError: null,
      startedAt: '2026-11-23T00:00:00.000Z',
      updatedAt: '2026-11-23T00:01:00.000Z'
    };
    await fixture.service.upsertPreviewSession(previewRecord);

    const disk = JSON.parse(fs.readFileSync(path.join(fixture.directory, 'projects.json'), 'utf8'));
    assert.equal(disk.previewSessions.length, 1);
    assert.equal(disk.previewSessions[0].previewId, previewRecord.previewId);
    assert.equal('capabilityToken' in disk.previewSessions[0], false);

    const restored = Object.create(ProjectPersistenceService.prototype) as any;
    restored.storePath = path.join(fixture.directory, 'projects.json');
    restored.records = new Map();
    restored.previewSessions = new Map();
    restored.pool = null;
    restored.pgSchemaReady = false;
    restored.projectWriteLocks = new Map();
    restored.loadFromDisk();

    const loaded = await restored.getPreviewSessionByIdForOwner(previewRecord.previewId, 'tenant-a');
    assert.equal(loaded?.projectId, 'preview-project');
    assert.equal(loaded?.ownerUserId, 'tenant-a');
    assert.equal(loaded?.status, 'RUNNING');
    assert.equal((await restored.getPreviewSessionByProjectIdForOwner('preview-project', 'tenant-a'))?.previewId, previewRecord.previewId);
    assert.equal(await restored.getPreviewSessionByIdForOwner(previewRecord.previewId, 'tenant-b'), null);
    assert.equal(await restored.getPreviewSessionByProjectIdForOwner('preview-project', 'tenant-b'), null);

    await assert.rejects(
      () => restored.upsertPreviewSession({ ...previewRecord, ownerUserId: 'tenant-b' }),
      /FORBIDDEN_PROJECT_OWNERSHIP/
    );
  } finally {
    fixture.cleanup();
  }
});


test('PostgreSQL project reads refresh stale cache and authoritative misses do not resurrect deleted records', async () => {
  const fixture = createIsolatedService();
  const pool = new FakeProjectPool();
  const service = fixture.service as any;
  service.pool = pool;
  service.pgSchemaReady = true;
  try {
    const created = await fixture.service.upsertProject({
      projectId: 'fresh-project',
      ownerUserId: 'tenant-a',
      name: 'Initial name'
    });
    service.records.set('fresh-project', { ...created, name: 'stale cached name' });
    pool.rows.get('fresh-project').name = 'latest database name';

    const fresh = await fixture.service.getProjectByIdForOwner('fresh-project', 'tenant-a');
    assert.equal(fresh?.name, 'latest database name');

    service.records.set('deleted-project', {
      ...created,
      projectId: 'deleted-project',
      project_id: 'deleted-project',
      id: 'deleted-project'
    });
    const missing = await fixture.service.getProjectByIdForOwner('deleted-project', 'tenant-a');
    assert.equal(missing, null);
    assert.equal(service.records.has('deleted-project'), false);
    assert.equal(service.deletedProjectIds.has('deleted-project'), true);

    const restored = Object.create(ProjectPersistenceService.prototype) as any;
    restored.storePath = path.join(fixture.directory, 'projects.json');
    restored.records = new Map();
    restored.deletedProjectIds = new Set();
    restored.previewSessions = new Map();
    restored.pool = null;
    restored.pgSchemaReady = false;
    restored.projectWriteLocks = new Map();
    restored.loadFromDisk();
    assert.equal(await restored.getProjectByIdForOwner('deleted-project', 'tenant-a'), null);
  } finally {
    fixture.cleanup();
  }
});

test('successful PostgreSQL tenant lists never merge stale cached projects', async () => {
  const fixture = createIsolatedService();
  const pool = new FakeProjectPool();
  const service = fixture.service as any;
  service.pool = pool;
  service.pgSchemaReady = true;
  try {
    await fixture.service.upsertProject({
      projectId: 'database-current',
      ownerUserId: 'tenant-a',
      name: 'Current database project'
    });
    service.records.set('stale-cache-only', {
      ...service.records.get('database-current'),
      projectId: 'stale-cache-only',
      project_id: 'stale-cache-only',
      id: 'stale-cache-only',
      name: 'Stale cached project'
    });

    const projects = await fixture.service.listProjects('tenant-a', false);
    assert.deepEqual(projects.map(project => project.projectId), ['database-current']);
  } finally {
    fixture.cleanup();
  }
});


test('project deletion tombstones survive restart and prevent stale JSON resurrection', async () => {
  const fixture = createIsolatedService();
  try {
    await fixture.service.upsertProject({
      projectId: 'deleted-durable-project',
      ownerUserId: 'tenant-a',
      name: 'Project to delete'
    });
    assert.equal(await fixture.service.deleteProject('deleted-durable-project', 'tenant-a', false), true);
    assert.equal(await fixture.service.getProjectByIdForOwner('deleted-durable-project', 'tenant-a'), null);

    const disk = JSON.parse(fs.readFileSync(path.join(fixture.directory, 'projects.json'), 'utf8'));
    assert.deepEqual(disk.deletedProjectIds, ['deleted-durable-project']);
    assert.equal(disk.projects.some((project: any) => project.projectId === 'deleted-durable-project'), false);

    const restored = Object.create(ProjectPersistenceService.prototype) as any;
    restored.storePath = path.join(fixture.directory, 'projects.json');
    restored.records = new Map();
    restored.deletedProjectIds = new Set();
    restored.previewSessions = new Map();
    restored.pool = null;
    restored.pgSchemaReady = false;
    restored.projectWriteLocks = new Map();
    restored.loadFromDisk();

    assert.equal(await restored.getProjectByIdForOwner('deleted-durable-project', 'tenant-a'), null);
    assert.deepEqual(await restored.listProjects('tenant-a', false), []);

    const recreated = await restored.upsertProject({
      projectId: 'deleted-durable-project',
      ownerUserId: 'tenant-b',
      name: 'New project after deletion'
    });
    assert.equal(recreated.ownerUserId, 'tenant-b');
    assert.equal(restored.deletedProjectIds.has('deleted-durable-project'), false);
  } finally {
    fixture.cleanup();
  }
});


test('owner-scoped project reads do not reveal another tenant project', async () => {
  const fixture = createIsolatedService();
  try {
    await fixture.service.upsertProject({
      projectId: 'private-read-project',
      ownerUserId: 'tenant-a',
      name: 'Tenant A private project',
      files: { '/private.txt': 'tenant-a-only' }
    });
    assert.equal(await fixture.service.getProjectByIdForOwner('private-read-project', 'tenant-b'), null);
    assert.equal((await fixture.service.getProjectByIdForOwner('private-read-project', 'tenant-a'))?.name,
      'Tenant A private project');
    await assert.rejects(
      () => fixture.service.getProjectByIdForAdmin('private-read-project', false),
      /FORBIDDEN_ADMIN_SCOPE/
    );
    assert.equal((await fixture.service.getProjectByIdForAdmin('private-read-project', true))?.ownerUserId, 'tenant-a');
  } finally {
    fixture.cleanup();
  }
});


test('PostgreSQL project lookup applies owner predicate before returning project data', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anny-project-owner-read-'));
  const pool = new FakeProjectPool();
  pool.rows.set('owner-scoped-project', {
    project_id: 'owner-scoped-project',
    owner_user_id: 'tenant-a',
    session_id: null,
    name: 'Tenant A private project',
    description: '',
    project_type: 'website',
    category: 'Website',
    model: 'Akinwumi Core',
    status: 'Active',
    version: 1,
    build_status: 'READY',
    preview_status: 'STOPPED',
    files: { '/private.txt': 'tenant-a-only' },
    manifest: null,
    build_logs: [],
    last_error: null,
    created_at: '2026-12-22T00:00:00.000Z',
    updated_at: '2026-12-22T00:00:00.000Z'
  });
  const service = Object.create(ProjectPersistenceService.prototype) as any;
  service.storePath = path.join(directory, 'projects.json');
  service.records = new Map();
  service.deletedProjectIds = new Set();
  service.previewSessions = new Map();
  service.pool = pool;
  service.pgSchemaReady = true;
  service.projectWriteLocks = new Map();

  try {
    assert.equal(await service.getProjectByIdForOwner('owner-scoped-project', 'tenant-b'), null);
    const owned = await service.getProjectByIdForOwner('owner-scoped-project', 'tenant-a');
    assert.equal(owned?.ownerUserId, 'tenant-a');
    assert.equal(owned?.files['/private.txt'], 'tenant-a-only');
    await assert.rejects(
      () => service.getProjectByIdForAdmin('owner-scoped-project', false),
      /FORBIDDEN_ADMIN_SCOPE/
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test('preview-session reads are tenant-scoped and admin access is explicit', async () => {
  const fixture = createIsolatedService();
  try {
    await fixture.service.upsertProject({
      projectId: 'preview-owner-project',
      ownerUserId: 'tenant-a',
      name: 'Tenant A preview project',
      files: { '/src/App.tsx': 'export default function App() { return null; }' }
    });
    const preview = await fixture.service.upsertPreviewSession({
      previewId: 'prev_0123456789abcdef01234567',
      projectId: 'preview-owner-project',
      ownerUserId: 'tenant-a',
      name: 'Tenant A preview',
      version: 1,
      status: 'RUNNING',
      runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX',
      entryFile: '/src/App.tsx',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    assert.equal(await fixture.service.getPreviewSessionByIdForOwner(preview.previewId, 'tenant-b'), null);
    assert.equal((await fixture.service.getPreviewSessionByIdForOwner(preview.previewId, 'tenant-a'))?.ownerUserId, 'tenant-a');
    assert.equal(await fixture.service.getPreviewSessionByProjectIdForOwner('preview-owner-project', 'tenant-b'), null);
    assert.equal((await fixture.service.getPreviewSessionByProjectIdForOwner('preview-owner-project', 'tenant-a'))?.previewId, preview.previewId);
    await assert.rejects(
      () => fixture.service.getPreviewSessionByIdForAdmin(preview.previewId, false),
      /FORBIDDEN_ADMIN_SCOPE/
    );
    assert.equal((await fixture.service.getPreviewSessionByIdForAdmin(preview.previewId, true))?.ownerUserId, 'tenant-a');
  } finally {
    fixture.cleanup();
  }
});

test('preview lifecycle compare-and-set rejects a stale concurrent transition', async () => {
  const fixture = createIsolatedService();
  try {
    await fixture.service.upsertProject({
      projectId: 'preview-cas-project',
      ownerUserId: 'tenant-a',
      name: 'Preview CAS project'
    });
    const initialUpdatedAt = '2026-12-22T10:00:00.000Z';
    const initial = {
      previewId: 'prev_aaaaaaaaaaaaaaaa',
      projectId: 'preview-cas-project',
      ownerUserId: 'tenant-a',
      name: 'Preview CAS project',
      version: 1,
      status: 'RUNNING' as const,
      runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX' as const,
      entryFile: '/src/App.tsx',
      lastError: null,
      startedAt: initialUpdatedAt,
      updatedAt: initialUpdatedAt,
      capabilityExpiresAt: '2026-12-23T10:00:00.000Z',
      capabilityRevokedAt: null
    };
    await fixture.service.upsertPreviewSession(initial);
    const firstTransition = {
      ...initial,
      status: 'STOPPED' as const,
      updatedAt: '2026-12-22T10:00:01.000Z',
      capabilityRevokedAt: '2026-12-22T10:00:01.000Z'
    };
    const staleRefresh = {
      ...initial,
      status: 'RUNNING' as const,
      updatedAt: '2026-12-22T10:00:02.000Z',
      capabilityExpiresAt: '2026-12-23T10:00:02.000Z'
    };
    const outcomes = await Promise.allSettled([
      fixture.service.compareAndSetPreviewSession(firstTransition, initialUpdatedAt),
      fixture.service.compareAndSetPreviewSession(staleRefresh, initialUpdatedAt)
    ]);
    assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter(result => result.status === 'rejected').length, 1);
    const final = await fixture.service.getPreviewSessionByProjectIdForOwner('preview-cas-project', 'tenant-a');
    assert.equal(final?.status, 'STOPPED');
    assert.ok(final?.capabilityRevokedAt);
  } finally {
    fixture.cleanup();
  }
});
