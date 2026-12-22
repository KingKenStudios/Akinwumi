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
