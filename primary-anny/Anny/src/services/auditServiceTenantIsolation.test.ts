import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuditService } from './auditService';

test('local audit reads expose only events belonging to the requesting user', async () => {
  const service = AuditService.getInstance();
  const suffix = Date.now().toString(36);
  const userA = `audit-tenant-a-${suffix}`;
  const userB = `audit-tenant-b-${suffix}`;

  await service.logEvent({ action: 'security_alert', userId: userA, details: 'Tenant A private audit event' });
  await service.logEvent({ action: 'login', userId: userB, details: 'Tenant B private audit event' });

  const aLogs = service.getRecentLocalLogsForUser(userA, 25);
  assert.ok(aLogs.some(entry => entry.userId === userA && entry.rawDetails === 'Tenant A private audit event'));
  assert.ok(aLogs.every(entry => entry.userId === userA));
  assert.ok(!aLogs.some(entry => entry.userId === userB));

  assert.throws(() => service.getRecentLocalLogsForUser('   '), /AUDIT_OWNER_SCOPE_REQUIRED/);
  assert.throws(() => service.getRecentLocalLogsForUser('bad\\u0000user'), /AUDIT_OWNER_SCOPE_REQUIRED/);
});
