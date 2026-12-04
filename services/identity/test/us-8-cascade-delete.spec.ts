import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from './helpers/http';
import { hashRefreshToken } from '../src/auth/refreshToken';
import { cookie, token, testEnv as authEnv } from './helpers/fixtures';
import { catalogDb, communityDb, identityDb, databaseUrl, provision, clean, dispose, failDeletes, snapshot } from './helpers/us8-postgres';

const testEnv = { ...authEnv, identityUrl: '', catalogUrl: '', communityUrl: '' };
const storage = { remove: vi.fn(async (_key: string) => undefined) };
vi.mock('../src/config/env', () => ({ env: testEnv }));
vi.mock('../../catalog/src/config/env', () => ({ env: testEnv }));
vi.mock('../../community/src/config/env', () => ({ env: testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/us8-postgres.js')).identityDb }));
vi.mock('../../catalog/src/db/prisma', async () => ({ prisma: (await import('./helpers/us8-postgres.js')).catalogDb }));
vi.mock('../../community/src/db/prisma', async () => ({ prisma: (await import('./helpers/us8-postgres.js')).communityDb }));
vi.mock('../../catalog/src/storage/file-storage', () => ({ FileStorage: storage }));

// Dynamic imports in beforeAll let the environment doubles initialize before the apps load.
describe.skipIf(!databaseUrl)('US-8 PostgreSQL cascade deletion (requires US8_TEST_DATABASE_URL or CI database)', () => {
  let services: Awaited<ReturnType<typeof serve>>[] = [];
  let identityUrl: string;
  let adminId: string;
  let admin: string;
  const password = randomUUID();
  let passwordHash: string;

  beforeAll(async () => {
    await provision();
    passwordHash = await argon2.hash(password);
    const apps = await Promise.all([
      import('../src/app.js'), import('../../catalog/src/app.js'), import('../../community/src/app.js'),
    ]);
    // Keep every started server available for cleanup even if a later bind fails.
    for (const { app } of apps) services.push(await serve(app));
    identityUrl = testEnv.identityUrl = services[0]!.url;
    testEnv.catalogUrl = services[1]!.url;
    testEnv.communityUrl = services[2]!.url;
  });
  afterAll(async () => {
    try { await Promise.all(services.map(({ server }) => close(server))); }
    finally { await dispose(); }
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await clean();
    adminId = (await user('ADMIN', 'ACTIVE')).id;
    admin = cookie(await token({ sub: adminId, role: 'ADMIN' }));
  });
  afterEach(clean);

  async function user(role: 'USER' | 'ADMIN', status: 'ACTIVE' | 'SUSPENDED', violations = status === 'SUSPENDED' ? 5 : 0) {
    const id = randomUUID();
    return identityDb.user.create({ data: {
      id, username: `us8-${id}`, email: `${id}@example.test`, passwordHash, role, status,
      suspendedAt: status === 'SUSPENDED' ? new Date() : null, confirmedViolations: violations,
      violations: { create: Array.from({ length: violations }, () => ({ reportId: randomUUID() })) },
      sessions: { create: { refreshTokenHash: hashRefreshToken(id), expiresAt: new Date(Date.now() + 3600_000) } },
    } });
  }

  async function content(ownerId: string) {
    const asset = await catalogDb.asset.create({ data: {
      ownerId, name: 'US-8 asset', type: '3d', fileName: 'test.obj', fileSize: 10,
      fileKey: `assets/${randomUUID()}`, previewKey: `previews/${randomUUID()}`,
      contentType: 'application/octet-stream', previewContentType: 'image/png',
    } });
    const collection = await communityDb.collection.create({ data: {
      ownerId, name: 'US-8 collection', assets: { create: { assetId: asset.id } },
    } });
    return { asset, collection };
  }

  function remove(id: string, sessionCookie = admin) {
    return request(identityUrl, `/api/users/${id}`, {
      method: 'DELETE', headers: sessionCookie ? { Cookie: sessionCookie } : {},
    });
  }

  async function report(authorId: string, assetId: string, assetOwnerId: string, status: 'open' | 'resolved' | 'rejected') {
    return communityDb.report.create({ data: {
      authorId, assetId, assetOwnerId, assetName: 'US-8 asset', reason: 'spam', status,
      ...(status === 'open' ? {} : { decidedById: adminId, decidedAt: new Date() }),
    } });
  }

  it('TC-US8-01/02: permanently deletes the account and dependents while retaining shared content and moderation history', async () => {
    const target = await user('USER', 'SUSPENDED');
    const other = await user('USER', 'ACTIVE');
    const own = await content(target.id);
    const unrelated = await content(other.id);
    await communityDb.review.createMany({ data: [
      { authorId: target.id, assetId: unrelated.asset.id, rating: 3 },
      { authorId: other.id, assetId: own.asset.id, rating: 2 },
      { authorId: adminId, assetId: unrelated.asset.id, rating: 4 },
    ] });
    await communityDb.collectionAsset.createMany({ data: [
      { collectionId: own.collection.id, assetId: unrelated.asset.id },
      { collectionId: unrelated.collection.id, assetId: own.asset.id },
    ] });
    const tag = await catalogDb.tag.create({ data: { name: 'us8-shared', assets: { create: [
      { assetId: own.asset.id }, { assetId: unrelated.asset.id },
    ] } } });
    const deletedReports = await Promise.all([
      report(target.id, unrelated.asset.id, other.id, 'open'),
      report(other.id, own.asset.id, target.id, 'open'),
      report(other.id, own.asset.id, target.id, 'rejected'),
    ]);
    const retainedReports = await Promise.all([
      report(target.id, unrelated.asset.id, other.id, 'resolved'),
      report(target.id, unrelated.asset.id, other.id, 'rejected'),
      report(other.id, own.asset.id, target.id, 'resolved'),
    ]);
    // The five violation IDs correspond to five accepted reports, kept as history after deletion.
    for (const { reportId } of await identityDb.violation.findMany({ where: { userId: target.id } })) {
      await communityDb.report.create({ data: {
        id: reportId, authorId: other.id, assetId: own.asset.id, assetOwnerId: target.id,
        assetName: own.asset.name, reason: 'spam', status: 'resolved', decidedById: adminId, decidedAt: new Date(),
      } });
    }
    await identityDb.auditLog.create({ data: { action: 'userDeleted', objectType: 'user', objectId: randomUUID(), actorId: adminId } });
    await catalogDb.auditLog.create({ data: { action: 'assetCreated', objectType: 'asset', objectId: own.asset.id, actorId: target.id } });
    await communityDb.auditLog.create({ data: { action: 'reportResolved', objectType: 'report', objectId: retainedReports[0]!.id, actorId: adminId } });
    const oldCookie = cookie(await token({ sub: target.id }));
    const before = await snapshot();
    expect(before.sessions.filter((row) => row.userId === target.id)).toHaveLength(1);
    expect(before.violations.filter((row) => row.userId === target.id)).toHaveLength(5);
    const list = await request(identityUrl, '/api/users?status=suspended', { headers: { Cookie: admin } });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({ itemList: [expect.objectContaining({ id: target.id, username: target.username, status: 'SUSPENDED', confirmedViolations: 5 })] });
    const profile = await request(identityUrl, `/api/users/${target.id}`, { headers: { Cookie: admin } });
    expect(profile.status).toBe(200);
    expect(await profile.json()).toMatchObject({ id: target.id, status: 'SUSPENDED', confirmedViolations: 5 });

    const response = await remove(target.id);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    const after = await snapshot();
    expect(after.users).toEqual(before.users.filter((row) => row.id !== target.id));
    expect(after.sessions).toEqual(before.sessions.filter((row) => row.userId !== target.id));
    expect(after.violations).toEqual([]);
    expect(after.assets).toEqual([unrelated.asset]);
    expect(after.tags).toEqual([tag]);
    expect(after.assetTags).toEqual([{ assetId: unrelated.asset.id, tagId: tag.id }]);
    expect(after.collections).toEqual([unrelated.collection]);
    expect(after.links).toEqual(before.links.filter((row) => row.collectionId === unrelated.collection.id && row.assetId === unrelated.asset.id));
    expect(after.reviews).toEqual(before.reviews.filter((row) => row.authorId !== target.id && row.assetId !== own.asset.id));
    expect(after.reports).toEqual(before.reports.filter((row) => !deletedReports.some(({ id }) => id === row.id))
      .map((row) => row.assetId === own.asset.id ? { ...row, assetId: null } : row));
    expect(after.reports).toHaveLength(retainedReports.length + 5);
    expect(after.catalogAudit).toEqual(before.catalogAudit);
    expect(after.communityAudit).toEqual(before.communityAudit);
    expect(after.identityAudit).toEqual(expect.arrayContaining(before.identityAudit));
    expect(after.identityAudit).toHaveLength(before.identityAudit.length + 1);
    expect(after.identityAudit).toContainEqual(expect.objectContaining({ action: 'userDeleted', objectId: target.id, actorId: adminId }));
    expect(storage.remove.mock.calls.map(([key]) => key).sort()).toEqual([own.asset.fileKey, own.asset.previewKey].sort());
    const remaining = await request(identityUrl, '/api/users?status=suspended', { headers: { Cookie: admin } });
    expect(remaining.status).toBe(200);
    expect(await remaining.json()).toMatchObject({ itemList: [] });
    expect((await request(identityUrl, `/api/users/${target.id}`, { headers: { Cookie: admin } })).status).toBe(404);
    expect((await request(identityUrl, '/api/auth/me', { headers: { Cookie: oldCookie } })).status).toBe(401);
    const login = await request(identityUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: target.email, password }),
    });
    expect(login.status).toBe(401);
    expect(await login.json()).toEqual({ error: 'Invalid email or password.' });
    expect((await request(identityUrl, '/api/auth/refresh', { method: 'POST', headers: { Cookie: `refresh_token=${target.id}` } })).status).toBe(401);
  });

  it.each(['another admin', 'self'] as const)('TC-US8-03: rejects deletion of a suspended administrator (%s) before any cascade', async (kind) => {
    const target = kind === 'self'
      ? await identityDb.user.update({ where: { id: adminId }, data: { status: 'SUSPENDED', confirmedViolations: 5, suspendedAt: new Date(), violations: { create: Array.from({ length: 5 }, () => ({ reportId: randomUUID() })) } } })
      : await user('ADMIN', 'SUSPENDED');
    await content(target.id);
    const before = await snapshot();

    const response = await remove(target.id);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'An admin account cannot be deleted.' });
    expect(await snapshot()).toEqual(before);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it.each(['regular user', 'guest'] as const)('TC-US8-04: rejects a %s and preserves all persistent data', async (actor) => {
    const target = await user('USER', 'SUSPENDED');
    await content(target.id);
    const sessionCookie = actor === 'guest' ? '' : cookie(await token({ sub: (await user('USER', 'ACTIVE')).id }));
    const before = await snapshot();

    const response = await remove(target.id, sessionCookie);

    expect(response.status).toBe(actor === 'guest' ? 401 : 403);
    expect(await response.json()).toEqual({ error: actor === 'guest' ? 'Authentication required.' : 'Forbidden' });
    expect(await snapshot()).toEqual(before);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('TC-US8-05: rejects an active account even with five confirmed violations', async () => {
    const target = await user('USER', 'ACTIVE', 5);
    await content(target.id);
    const before = await snapshot();

    const response = await remove(target.id);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Only a suspended account can be deleted.' });
    expect(await snapshot()).toEqual(before);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it.each([0, 4])('TC-US8-05: rejects a suspended account with only %i confirmed violations', async (count) => {
    const target = await user('USER', 'SUSPENDED', count);
    await content(target.id);
    const before = await snapshot();

    const response = await remove(target.id);

    // US-8 requires five confirmed violations; 409 follows the existing precondition-error convention.
    expect(response.status).toBe(409);
    expect(await snapshot()).toEqual(before);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('TC-US8-07: unknown and already deleted accounts return 404 without changing unrelated data', async () => {
    const other = await user('USER', 'ACTIVE');
    await content(other.id);
    const target = await user('USER', 'SUSPENDED');
    expect((await remove(target.id)).status).toBe(204);
    const before = await snapshot();
    storage.remove.mockClear();
    for (const id of [randomUUID(), target.id]) {
      const response = await remove(id);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'User account does not exist.' });
      expect(await snapshot()).toEqual(before);
      expect(storage.remove).not.toHaveBeenCalled();
    }
  });

  it.each(['community', 'catalog'] as const)('TC-US8-08: a %s database failure leaves the suspended account and all content unchanged', async (service) => {
    const target = await user('USER', 'SUSPENDED');
    await content(target.id);
    const unrelated = await content((await user('USER', 'ACTIVE')).id);
    await communityDb.review.create({ data: { authorId: target.id, assetId: unrelated.asset.id, rating: 4 } });
    const before = await snapshot();
    const restore = await failDeletes(service, service === 'community' ? 'collection' : 'asset');
    try {
      const response = await remove(target.id);

      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: 'Deleting the content of the user failed; the account was not deleted.' });
      expect(await identityDb.user.findUnique({ where: { id: target.id } })).toEqual(target);
      expect(storage.remove).not.toHaveBeenCalled();
      expect(await snapshot()).toEqual(before);
    } finally { await restore(); }
  });
});
