import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { PreviewRuntimeService } from './previewRuntimeService';
import { projectPersistenceService } from './projectPersistenceService';

function createPreviewRuntimeForRestoreTest(): PreviewRuntimeService {
  const service = Object.create(PreviewRuntimeService.prototype) as any;
  service.sessionsById = new Map();
  service.previewIdByProject = new Map();
  service.localCapabilitySecret = null;
  service.cachedReactVendorJs = null;
  service.tailwindCompilerPromise = null;
  service.compiledCssCache = new Map();
  return service as PreviewRuntimeService;
}

test('preview sessions and capability URLs restore after a fresh runtime instance', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anny-preview-restore-'));
  const originalDataDir = process.env.ANNY_DATA_DIR;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const singleton = projectPersistenceService as any;
  const originalPool = singleton.pool;

  try {
    process.env.ANNY_DATA_DIR = directory;
    delete process.env.SESSION_SECRET;
    singleton.pool = null;
    projectPersistenceService.setPersistencePathForTests(path.join(directory, 'projects.json'));

    await projectPersistenceService.upsertProject({
      projectId: 'preview-restore-project',
      ownerUserId: 'tenant-a',
      name: 'Preview restore project',
      files: { '/src/App.tsx': 'export default function App(){ return null; }' }
    });

    const persistedAt = '2026-11-23T10:00:00.000Z';
    await projectPersistenceService.upsertPreviewSession({
      previewId: 'prev_0123456789abcdef01234567',
      projectId: 'preview-restore-project',
      ownerUserId: 'tenant-a',
      name: 'Preview restore project',
      version: 1,
      status: 'RUNNING',
      runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX',
      entryFile: '/src/App.tsx',
      lastError: null,
      startedAt: persistedAt,
      updatedAt: persistedAt
    });

    const firstRuntime = createPreviewRuntimeForRestoreTest();
    const secondRuntime = createPreviewRuntimeForRestoreTest();
    const first = await firstRuntime.getPreviewSessionStatus(
      'prev_0123456789abcdef01234567',
      'tenant-a',
      false
    );
    const restoredAfterRestart = await secondRuntime.getPreviewSessionStatus(
      'prev_0123456789abcdef01234567',
      'tenant-a',
      false
    );

    assert.equal(first.capabilityToken, restoredAfterRestart.capabilityToken);
    assert.equal(first.previewUrl, restoredAfterRestart.previewUrl);
    assert.equal(first.capabilityExpiresAt, restoredAfterRestart.capabilityExpiresAt);
    assert.equal(first.capabilityRevokedAt, null);
    assert.equal(first.capabilityExpiresAt, '2026-11-24T10:00:00.000Z');
    assert.match(first.previewUrl, /token=[a-f0-9]{64}/);
    assert.equal(fs.statSync(path.join(directory, 'preview-capability.key')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(directory, 'projects.json')).mode & 0o777, 0o600);
    await assert.rejects(
      () => secondRuntime.getPreviewSessionStatus(first.previewId, 'tenant-b', false),
      /PREVIEW_SESSION_NOT_FOUND/
    );
  } finally {
    singleton.pool = originalPool;
    if (originalDataDir === undefined) delete process.env.ANNY_DATA_DIR;
    else process.env.ANNY_DATA_DIR = originalDataDir;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('preview capability serving rejects expired credentials before loading project files', async () => {
  const runtime = createPreviewRuntimeForRestoreTest() as any;
  const session = {
    previewId: 'prev_0123456789abcdef01234567',
    projectId: 'preview-expired-project',
    ownerUserId: 'tenant-a',
    name: 'Expired preview',
    version: 1,
    status: 'RUNNING',
    capabilityToken: 'a'.repeat(64),
    previewUrl: '/preview',
    runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX',
    entryFile: '/src/App.tsx',
    startedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    updatedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    capabilityExpiresAt: new Date(Date.now() - 1000).toISOString(),
    capabilityRevokedAt: null
  };
  runtime.loadPersistedSession = async () => session;
  await assert.rejects(
    () => runtime.serveIsolatedPreviewHtml(session.previewId, session.capabilityToken),
    /PREVIEW_CAPABILITY_EXPIRED/
  );
});

test('preview capability serving rejects revoked credentials even before expiry', async () => {
  const runtime = createPreviewRuntimeForRestoreTest() as any;
  const session = {
    previewId: 'prev_0123456789abcdef01234567',
    projectId: 'preview-revoked-project',
    ownerUserId: 'tenant-a',
    name: 'Revoked preview',
    version: 1,
    status: 'STOPPED',
    capabilityToken: 'b'.repeat(64),
    previewUrl: '/preview',
    runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX',
    entryFile: '/src/App.tsx',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    capabilityExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    capabilityRevokedAt: new Date().toISOString()
  };
  runtime.loadPersistedSession = async () => session;
  await assert.rejects(
    () => runtime.serveIsolatedPreviewHtml(session.previewId, session.capabilityToken),
    /PREVIEW_SESSION_STOPPED/
  );
});

test('stopping a preview persists capability revocation across runtime restart', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anny-preview-revoke-'));
  const originalDataDir = process.env.ANNY_DATA_DIR;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const singleton = projectPersistenceService as any;
  const originalPool = singleton.pool;
  const previewId = 'prev_0123456789abcdef01234567';

  try {
    process.env.ANNY_DATA_DIR = directory;
    delete process.env.SESSION_SECRET;
    singleton.pool = null;
    projectPersistenceService.setPersistencePathForTests(path.join(directory, 'projects.json'));
    await projectPersistenceService.upsertProject({
      projectId: 'preview-revoke-project',
      ownerUserId: 'tenant-a',
      name: 'Preview revoke project',
      files: { '/src/App.tsx': 'export default function App(){ return null; }' }
    });
    const updatedAt = new Date().toISOString();
    await projectPersistenceService.upsertPreviewSession({
      previewId,
      projectId: 'preview-revoke-project',
      ownerUserId: 'tenant-a',
      name: 'Preview revoke project',
      version: 1,
      status: 'RUNNING',
      runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX',
      entryFile: '/src/App.tsx',
      startedAt: updatedAt,
      updatedAt,
      capabilityExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      capabilityRevokedAt: null
    });

    const firstRuntime = createPreviewRuntimeForRestoreTest();
    const beforeStop = await firstRuntime.getPreviewSessionStatus(previewId, 'tenant-a', false);
    const stopped = await firstRuntime.stopPreviewSession(previewId, 'tenant-a', false);
    assert.ok(stopped.capabilityRevokedAt);
    const persisted = JSON.parse(fs.readFileSync(path.join(directory, 'projects.json'), 'utf8'));
    assert.ok(persisted.previewSessions[0].capabilityRevokedAt);

    const restartedRuntime = createPreviewRuntimeForRestoreTest();
    const restored = await restartedRuntime.getPreviewSessionStatus(previewId, 'tenant-a', false);
    assert.equal(restored.status, 'STOPPED');
    assert.equal(restored.capabilityRevokedAt, stopped.capabilityRevokedAt);
    await assert.rejects(
      () => restartedRuntime.serveIsolatedPreviewHtml(previewId, beforeStop.capabilityToken),
      /PREVIEW_SESSION_STOPPED/
    );
  } finally {
    singleton.pool = originalPool;
    if (originalDataDir === undefined) delete process.env.ANNY_DATA_DIR;
    else process.env.ANNY_DATA_DIR = originalDataDir;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('rotating the preview capability secret invalidates previously issued URLs', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anny-preview-secret-rotation-'));
  const originalDataDir = process.env.ANNY_DATA_DIR;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const singleton = projectPersistenceService as any;
  const originalPool = singleton.pool;
  const previewId = 'prev_0123456789abcdef01234567';

  try {
    process.env.ANNY_DATA_DIR = directory;
    process.env.SESSION_SECRET = crypto.randomBytes(48).toString('base64url');
    singleton.pool = null;
    projectPersistenceService.setPersistencePathForTests(path.join(directory, 'projects.json'));
    await projectPersistenceService.upsertProject({
      projectId: 'preview-secret-project',
      ownerUserId: 'tenant-a',
      name: 'Preview secret project',
      files: { '/src/App.tsx': 'export default function App(){ return null; }' }
    });
    const updatedAt = new Date().toISOString();
    await projectPersistenceService.upsertPreviewSession({
      previewId,
      projectId: 'preview-secret-project',
      ownerUserId: 'tenant-a',
      name: 'Preview secret project',
      version: 1,
      status: 'RUNNING',
      runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX',
      entryFile: '/src/App.tsx',
      startedAt: updatedAt,
      updatedAt,
      capabilityExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      capabilityRevokedAt: null
    });

    const firstRuntime = createPreviewRuntimeForRestoreTest();
    const first = await firstRuntime.getPreviewSessionStatus(previewId, 'tenant-a', false);
    process.env.SESSION_SECRET = crypto.randomBytes(48).toString('base64url');
    const rotatedRuntime = createPreviewRuntimeForRestoreTest();
    const rotated = await rotatedRuntime.getPreviewSessionStatus(previewId, 'tenant-a', false);
    assert.notEqual(rotated.capabilityToken, first.capabilityToken);
    await assert.rejects(
      () => rotatedRuntime.serveIsolatedPreviewHtml(previewId, first.capabilityToken),
      /UNAUTHORIZED_PREVIEW_CAPABILITY/
    );
  } finally {
    singleton.pool = originalPool;
    if (originalDataDir === undefined) delete process.env.ANNY_DATA_DIR;
    else process.env.ANNY_DATA_DIR = originalDataDir;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a stop racing an in-flight refresh cannot be overwritten by stale RUNNING state', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anny-preview-stop-refresh-race-'));
  const originalDataDir = process.env.ANNY_DATA_DIR;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const singleton = projectPersistenceService as any;
  const originalPool = singleton.pool;
  const previewId = 'prev_0123456789abcdef01234567';
  let signalRefreshStarted!: () => void;
  const refreshStarted = new Promise<void>(resolve => { signalRefreshStarted = resolve; });
  let releaseRefresh!: () => void;
  const holdRefresh = new Promise<void>(resolve => { releaseRefresh = resolve; });

  try {
    process.env.ANNY_DATA_DIR = directory;
    process.env.SESSION_SECRET = crypto.randomBytes(48).toString('base64url');
    singleton.pool = null;
    projectPersistenceService.setPersistencePathForTests(path.join(directory, 'projects.json'));
    await projectPersistenceService.upsertProject({
      projectId: 'preview-stop-refresh-race',
      ownerUserId: 'tenant-a',
      name: 'Preview race project',
      files: { '/src/App.tsx': 'export default function App(){ return null; }' }
    });
    const updatedAt = new Date(Date.now() - 5000).toISOString();
    await projectPersistenceService.upsertPreviewSession({
      previewId,
      projectId: 'preview-stop-refresh-race',
      ownerUserId: 'tenant-a',
      name: 'Preview race project',
      version: 1,
      status: 'RUNNING',
      runtimeMode: 'ISOLATED_OPQ_ORIGIN_SANDBOX',
      entryFile: '/src/App.tsx',
      startedAt: updatedAt,
      updatedAt,
      capabilityExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      capabilityRevokedAt: null
    });

    const runtime = createPreviewRuntimeForRestoreTest() as any;
    runtime.bundleStandaloneProjectHtml = async () => {
      signalRefreshStarted();
      await holdRefresh;
      return { html: '<html></html>', entryFile: '/src/App.tsx' };
    };
    const refreshPromise = runtime.createOrRefreshPreviewSession({
      projectId: 'preview-stop-refresh-race',
      ownerUserId: 'tenant-a'
    });
    await refreshStarted;
    const stopped = await runtime.stopPreviewSession(previewId, 'tenant-a', false);
    assert.equal(stopped.status, 'STOPPED');
    assert.ok(stopped.capabilityRevokedAt);

    releaseRefresh();
    await assert.rejects(() => refreshPromise, /PREVIEW_SESSION_CONCURRENT_MODIFICATION/);

    const final = await projectPersistenceService.getPreviewSessionByIdForOwner(previewId, 'tenant-a');
    assert.equal(final?.status, 'STOPPED');
    assert.ok(final?.capabilityRevokedAt);
  } finally {
    releaseRefresh?.();
    singleton.pool = originalPool;
    if (originalDataDir === undefined) delete process.env.ANNY_DATA_DIR;
    else process.env.ANNY_DATA_DIR = originalDataDir;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
