import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PostgresPlatform, requiresDurablePersistence } from './postgresPlatform.ts';

describe('PostgreSQL persistence mode', () => {
  test('requires durable persistence in production', () => {
    assert.equal(requiresDurablePersistence({ NODE_ENV: 'production' }), true);
  });

  test('allows explicit durable-persistence enforcement outside production', () => {
    assert.equal(requiresDurablePersistence({ NODE_ENV: 'test', ANNY_REQUIRE_DURABLE_PERSISTENCE: 'true' }), true);
  });

  test('does not infer production enforcement from an unset environment', () => {
    assert.equal(requiresDurablePersistence({ NODE_ENV: 'development' }), false);
  });
});


function createScopedPlatform() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const platform = Object.create(PostgresPlatform.prototype) as any;
  platform.pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql: String(sql), params });
      if (/^SELECT/i.test(String(sql).trim())) return { rows: [], rowCount: 0 };
      if (/^DELETE/i.test(String(sql).trim())) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    }
  };
  platform.inMemoryTables = new Map();
  platform.logAudit = async () => ({});
  return { platform: platform as PostgresPlatform, calls };
}

describe('PostgreSQL tenant-scoped repository operations', () => {
  test('requires an explicit non-anonymous owner for private inserts', async () => {
    const { platform } = createScopedPlatform();
    await assert.rejects(
      () => platform.insert('memory_items', { content: 'private' } as any),
      /POSTGRES_OWNER_REQUIRED/
    );
    await assert.rejects(
      () => platform.insert('studio_records', { title: 'private' } as any),
      /POSTGRES_OWNER_REQUIRED/
    );
  });

  test('owner lookup includes owner and optional scope predicates in SQL', async () => {
    const { platform, calls } = createScopedPlatform();
    assert.equal(await platform.findByIdForOwner('memory_items', 'known-id', 'tenant-a', 'private'), null);
    assert.match(calls[0].sql, /WHERE id = \$1 AND owner_user_id = \$2 AND/);
    assert.deepEqual(calls[0].params, ['known-id', 'tenant-a', 'private']);
  });

  test('owner list applies owner, scope, ordering, and limit in SQL', async () => {
    const { platform, calls } = createScopedPlatform();
    await platform.listForOwner('memory_items', 'tenant-b', { scope: 'private', limit: 25 });
    assert.match(calls[0].sql, /WHERE owner_user_id = \$1 AND/);
    assert.match(calls[0].sql, /ORDER BY created_at DESC, id DESC LIMIT \$3/);
    assert.deepEqual(calls[0].params, ['tenant-b', 'private', 25]);
  });

  test('owner delete includes the owner predicate and does not use unscoped delete', async () => {
    const { platform, calls } = createScopedPlatform();
    assert.equal(await platform.deleteForOwner('memory_items', 'known-id', 'tenant-a', 'private'), true);
    assert.match(calls[0].sql, /WHERE id = \$1 AND owner_user_id = \$2 AND/);
    assert.deepEqual(calls[0].params, ['known-id', 'tenant-a', 'private']);
    await assert.rejects(() => platform.delete('memory_items', 'known-id'), /POSTGRES_OWNER_SCOPE_REQUIRED/);
  });

  test('legacy unscoped private reads are rejected', async () => {
    const { platform } = createScopedPlatform();
    await assert.rejects(() => platform.findById('memory_items', 'known-id'), /POSTGRES_OWNER_SCOPE_REQUIRED/);
    await assert.rejects(() => platform.query('studio_records'), /POSTGRES_OWNER_SCOPE_REQUIRED/);
  });

  test('generic updates reject private records even in volatile in-memory mode', async () => {
    const platform = Object.create(PostgresPlatform.prototype) as any;
    const row = { id: 'memory-1', owner_user_id: 'tenant-a', content: 'original' };
    platform.pool = null;
    platform.inMemoryTables = new Map([
      ['memory_items', new Map([['memory-1', row]])]
    ]);
    await assert.rejects(
      () => platform.update('memory_items', 'memory-1', { content: 'tampered' } as any),
      /POSTGRES_OWNER_SCOPE_REQUIRED/
    );
    assert.equal(platform.inMemoryTables.get('memory_items').get('memory-1').content, 'original');
  });

  test('memory insert uses collision-resistant IDs and create-only SQL', async () => {
    const { platform, calls } = createScopedPlatform();
    const record = await platform.insert('memory_items', {
      owner_user_id: 'tenant-a',
      session_id: 'session-1',
      project_id: 'project-1',
      scope: 'private',
      type: 'preference',
      content: 'dark mode',
      importance: 0.9,
      source: 'chat'
    } as any);
    assert.match(record.id, /^memory_items_[0-9a-f-]{36}$/i);
    assert.match(calls[0].sql, /^\s*INSERT INTO memory_items/i);
    assert.doesNotMatch(calls[0].sql, /ON CONFLICT/i);
    assert.equal(calls[0].params[1], 'tenant-a');
  });
});


test('cross-tenant studio listing requires explicit administrator authorization', async () => {
  const { platform, calls } = createScopedPlatform();
  await assert.rejects(
    () => platform.listAllForAdmin('studio_records', false),
    /FORBIDDEN_ADMIN_SCOPE/
  );
  await platform.listAllForAdmin('studio_records', true, 40);
  assert.match(calls[0].sql, /FROM studio_records ORDER BY created_at DESC, id DESC LIMIT \$1/);
  assert.deepEqual(calls[0].params, [40]);
});


describe('PostgreSQL transaction semantics', () => {
  function createTransactionPlatform(failOn?: string) {
    const statements: string[] = [];
    let released = false;
    const client = {
      query: async (sql: string) => {
        statements.push(sql);
        if (sql === failOn) throw new Error('SIMULATED_QUERY_FAILURE');
        return { rows: [], rowCount: 1 };
      },
      release: () => { released = true; }
    };
    const platform = Object.create(PostgresPlatform.prototype) as any;
    platform.pool = { connect: async () => client };
    platform.inMemoryTables = new Map();
    platform.logAudit = async () => ({});
    return { platform: platform as PostgresPlatform, statements, wasReleased: () => released };
  }

  test('runs callback SQL on the checked-out client and commits on that same client', async () => {
    const fixture = createTransactionPlatform();
    const value = await fixture.platform.transaction(async transaction => {
      await transaction.query('INSERT INTO sample_table (id) VALUES ($1)', ['row-1']);
      return 'committed';
    });
    assert.equal(value, 'committed');
    assert.deepEqual(fixture.statements, [
      'BEGIN',
      'INSERT INTO sample_table (id) VALUES ($1)',
      'COMMIT'
    ]);
    assert.equal(fixture.wasReleased(), true);
  });

  test('rolls back on the checked-out client when callback SQL fails', async () => {
    const fixture = createTransactionPlatform('FAIL_QUERY');
    await assert.rejects(
      () => fixture.platform.transaction(async transaction => {
        await transaction.query('FAIL_QUERY');
        return 'unreachable';
      }),
      /SIMULATED_QUERY_FAILURE/
    );
    assert.deepEqual(fixture.statements, ['BEGIN', 'FAIL_QUERY', 'ROLLBACK']);
    assert.equal(fixture.wasReleased(), true);
  });

  test('restores the in-memory table snapshot when a memory transaction fails', async () => {
    const platform = Object.create(PostgresPlatform.prototype) as any;
    platform.pool = null;
    platform.inMemoryTables = new Map([
      ['sample', new Map([['before', { id: 'before', createdAt: 'now', updatedAt: 'now' }]])]
    ]);
    platform.logAudit = async () => ({});
    await assert.rejects(
      () => platform.transaction(async () => {
        platform.inMemoryTables.get('sample').set('after', {
          id: 'after', createdAt: 'now', updatedAt: 'now'
        });
        throw new Error('ABORT_MEMORY_TRANSACTION');
      }),
      /ABORT_MEMORY_TRANSACTION/
    );
    assert.equal(platform.inMemoryTables.get('sample').has('before'), true);
    assert.equal(platform.inMemoryTables.get('sample').has('after'), false);
  });
});


test('audit records use collision-resistant UUID identifiers', async () => {
  const platform = Object.create(PostgresPlatform.prototype) as any;
  platform.pool = null;
  platform.auditLogs = [];
  const first = await platform.logAudit({
    action: 'TEST_AUDIT',
    resource: 'test',
    details: {}
  });
  const second = await platform.logAudit({
    action: 'TEST_AUDIT',
    resource: 'test',
    details: {}
  });
  assert.match(first.id, /^audit_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.notEqual(first.id, second.id);
});

describe('PostgreSQL refresh-session identity binding', () => {
  function createRotationPlatform() {
    const statements: Array<{ sql: string; params: unknown[] }> = [];
    let released = false;
    const client = {
      query: async (sql: string, params: unknown[] = []) => {
        statements.push({ sql: String(sql), params });
        if (/UPDATE auth_sessions/i.test(String(sql))) {
          return {
            rowCount: 1,
            rows: [{ user_id: 'tenant-a', username: 'a@example.test', role: 'STANDARD' }]
          };
        }
        return { rowCount: 1, rows: [] };
      },
      release: () => { released = true; }
    };
    const platform = Object.create(PostgresPlatform.prototype) as any;
    platform.pool = { connect: async () => client };
    platform.authSessionSchemaPromise = Promise.resolve();
    return { platform: platform as PostgresPlatform, statements, wasReleased: () => released };
  }

  const replacement = {
    tokenHash: 'a'.repeat(64),
    refreshTokenHash: 'b'.repeat(64),
    userId: 'tenant-a',
    username: 'a@example.test',
    role: 'STANDARD',
    accessExpiresAt: Date.now() + 60_000,
    refreshExpiresAt: Date.now() + 3_600_000
  };

  test('rejects a replacement whose user, username, or role differs from the consumed session', async () => {
    const mismatches = [
      { ...replacement, userId: 'tenant-b' },
      { ...replacement, username: 'b@example.test' },
      { ...replacement, role: 'SOVEREIGN_ADMIN' }
    ];
    for (const candidate of mismatches) {
      const fixture = createRotationPlatform();
      const result = await fixture.platform.rotateAuthSession('c'.repeat(64), candidate);
      assert.equal(result, false);
      assert.match(fixture.statements[1].sql, /RETURNING user_id, username, role/);
      assert.equal(fixture.statements.some(entry => /INSERT INTO auth_sessions/i.test(entry.sql)), false);
      assert.equal(fixture.statements[fixture.statements.length - 1]?.sql, 'ROLLBACK');
      assert.equal(fixture.wasReleased(), true);
    }
  });

  test('commits a replacement only when user, username, and role match', async () => {
    const fixture = createRotationPlatform();
    const result = await fixture.platform.rotateAuthSession('c'.repeat(64), replacement);
    assert.equal(result, true);
    assert.equal(fixture.statements.some(entry => /INSERT INTO auth_sessions/i.test(entry.sql)), true);
    assert.equal(fixture.statements.at(-1)?.sql, 'COMMIT');
    assert.equal(fixture.wasReleased(), true);
  });
});
