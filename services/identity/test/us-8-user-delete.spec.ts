import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from './helpers/http';
import { cookie, token } from './helpers/fixtures';
import {
  catalogDb, communityDb, identityDb, ids, resetAll, seedAsset, seedCollection, seedReport, seedReview, seedUser,
  storage, testEnv,
} from './helpers/us8-data';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/us8-data.js')).testEnv }));
vi.mock('../../catalog/src/config/env', async () => ({ env: (await import('./helpers/us8-data.js')).testEnv }));
vi.mock('../../community/src/config/env', async () => ({ env: (await import('./helpers/us8-data.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/us8-data.js')).identityDb }));
vi.mock('../../catalog/src/db/prisma', async () => ({ prisma: (await import('./helpers/us8-data.js')).catalogDb }));
vi.mock('../../community/src/db/prisma', async () => ({ prisma: (await import('./helpers/us8-data.js')).communityDb }));
vi.mock('../../catalog/src/storage/file-storage', async () => ({ FileStorage: (await import('./helpers/us8-data.js')).storage }));

import { app as identityApp } from '../src/app';
import { app as catalogApp } from '../../catalog/src/app';
import { app as communityApp } from '../../community/src/app';
import { UserModel } from '../src/models/user.model';

const CONTENT_FAILED = 'Deleting the content of the user failed; the account was not deleted.';

describe('US-8 — delete a suspended user with the content (AM user/delete)', () => {
  let identity: Awaited<ReturnType<typeof serve>>;
  let catalog: Awaited<ReturnType<typeof serve>>;
  let community: Awaited<ReturnType<typeof serve>>;
  let adminId: string;
  let admin: string;

  beforeAll(async () => {
    [identity, catalog, community] = await Promise.all([serve(identityApp), serve(catalogApp), serve(communityApp)]);
    testEnv.identityUrl = identity.url;
  });
  afterAll(async () => {
    await Promise.all([identity, catalog, community].filter(Boolean).map((service) => close(service.server)));
  });

  beforeEach(async () => {
    resetAll();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    testEnv.catalogUrl = catalog.url;
    testEnv.communityUrl = community.url;
    adminId = seedUser('ADMIN', 'ACTIVE');
    admin = cookie(await token({ sub: adminId, role: 'ADMIN' }));
  });

  function remove(userId: string, sessionCookie?: string) {
    return request(identity.url, `/api/users/${userId}`, {
      method: 'DELETE', headers: sessionCookie ? { Cookie: sessionCookie } : {},
    });
  }

  it('TC-US8-01: the admin deletes a suspended user → 204, the account and all its content are gone', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    const otherId = seedUser('USER', 'ACTIVE');
    const ownAsset = seedAsset(userId, 'previews/own');
    const sameKeyAsset = seedAsset(userId, 'same');
    // An old asset whose preview is its file: the key is deleted once.
    Object.assign(catalogDb.asset.rows.find((row) => row.id === sameKeyAsset)!, { fileKey: 'same' });
    const otherAsset = seedAsset(otherId);
    // Content of the user.
    seedReview(userId, otherAsset);
    seedCollection(userId, [otherAsset]);
    seedReport(userId, otherAsset, 'open');
    const decidedByAdmin = seedReport(userId, otherAsset, 'rejected');
    // Content of others about the assets of the user.
    seedReview(otherId, ownAsset);
    const otherCollection = seedCollection(otherId, [ownAsset, otherAsset]);
    seedReport(otherId, ownAsset, 'open');
    seedReport(otherId, sameKeyAsset, 'rejected');
    const history = seedReport(otherId, ownAsset, 'resolved');
    // Content of others that stays.
    const otherReview = seedReview(otherId, otherAsset);

    const response = await remove(userId, admin);

    expect(response.status).toBe(204);
    expect(ids(identityDb.user.rows)).toEqual([adminId, otherId]);
    expect(identityDb.auditLog.rows).toEqual([
      expect.objectContaining({ action: 'userDeleted', objectType: 'user', objectId: userId, actorId: adminId }),
    ]);
    expect(ids(catalogDb.asset.rows)).toEqual([otherAsset]);
    expect(storage.remove.mock.calls.map(([key]) => key).sort())
      .toEqual([`assets/${ownAsset}`, 'same', 'previews/own'].sort());
    expect(ids(communityDb.review.rows)).toEqual([otherReview]);
    expect(ids(communityDb.collection.rows)).toEqual([otherCollection]);
    expect(communityDb.collectionAsset.rows).toEqual([{ collectionId: otherCollection, assetId: otherAsset }]);
    expect(communityDb.report.rows).toEqual([
      expect.objectContaining({ id: decidedByAdmin, status: 'rejected', assetId: otherAsset }),
      expect.objectContaining({ id: history, status: 'resolved', assetId: null, assetName: 'US-8 asset' }),
    ]);
  });

  it('TC-US8-02: a user without any content → 204 and userDeleted in the audit log', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    expect((await remove(userId, admin)).status).toBe(204);
    expect(ids(identityDb.user.rows)).toEqual([adminId]);
    expect(identityDb.auditLog.rows).toHaveLength(1);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('TC-US8-03: an active user → 409 and nothing is deleted anywhere', async () => {
    const userId = seedUser('USER', 'ACTIVE');
    seedAsset(userId);
    const response = await remove(userId, admin);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Only a suspended account can be deleted.' });
    expect(identityDb.user.rows).toHaveLength(2);
    expect(catalogDb.asset.rows).toHaveLength(1);
    expect(catalogDb.asset.findMany).not.toHaveBeenCalled();
  });

  it('TC-US8-04: an admin account → 403, also when it is suspended', async () => {
    const otherAdmin = seedUser('ADMIN', 'SUSPENDED');
    for (const target of [otherAdmin, adminId]) {
      const response = await remove(target, admin);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'An admin account cannot be deleted.' });
    }
    expect(identityDb.user.rows).toHaveLength(2);
  });

  it.each([0, 4])('a suspended user with %i confirmed violations is rejected before content cleanup', async (confirmedViolations) => {
    const userId = seedUser('USER', 'SUSPENDED');
    Object.assign(identityDb.user.rows.find((row) => row.id === userId)!, { confirmedViolations });
    const assetId = seedAsset(userId);
    seedReview(seedUser('USER', 'ACTIVE'), assetId);
    seedCollection(userId, [assetId]);
    const before = structuredClone({ users: identityDb.user.rows, assets: catalogDb.asset.rows,
      reviews: communityDb.review.rows, collections: communityDb.collection.rows, links: communityDb.collectionAsset.rows });

    const response = await remove(userId, admin);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Only an account with at least 5 confirmed violations can be deleted.' });
    expect(catalogDb.asset.findMany).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
    // The transactional model must independently enforce the same threshold.
    expect(await UserModel.delete(userId, adminId)).toBe(false);
    expect(identityDb.auditLog.rows).toEqual([]);
    expect({ users: identityDb.user.rows, assets: catalogDb.asset.rows,
      reviews: communityDb.review.rows, collections: communityDb.collection.rows, links: communityDb.collectionAsset.rows }).toEqual(before);
  });

  it('a suspended user above the five-violation threshold remains eligible for deletion', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    Object.assign(identityDb.user.rows.find((row) => row.id === userId)!, { confirmedViolations: 6 });
    const assetId = seedAsset(userId);

    expect((await remove(userId, admin)).status).toBe(204);

    expect(ids(identityDb.user.rows)).not.toContain(userId);
    expect(ids(catalogDb.asset.rows)).not.toContain(assetId);
    expect(identityDb.auditLog.rows).toEqual([
      expect.objectContaining({ action: 'userDeleted', objectId: userId, actorId: adminId }),
    ]);
  });

  it('TC-US8-05: an unknown or invalid id → 404', async () => {
    for (const id of [randomUUID(), 'not-a-uuid']) {
      const response = await remove(id, admin);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'User account does not exist.' });
    }
  });

  it('TC-US8-06: a normal user → 403, a guest → 401; nothing is deleted', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    const user = cookie(await token({ sub: seedUser('USER', 'ACTIVE'), role: 'USER' }));
    expect((await remove(userId, user)).status).toBe(403);
    expect((await remove(userId)).status).toBe(401);
    expect(ids(identityDb.user.rows)).toContain(userId);
  });

  it('TC-US8-07: community fails → 502, nothing is deleted, the account stays suspended; a retry deletes everything', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    const assetId = seedAsset(userId);
    seedReview(seedUser('USER', 'ACTIVE'), assetId);
    communityDb.review.failNext('deleteMany');

    const response = await remove(userId, admin);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: CONTENT_FAILED });
    expect(identityDb.user.rows.find((row) => row.id === userId)).toMatchObject({ status: 'SUSPENDED' });
    expect(identityDb.auditLog.rows).toEqual([]);
    expect(ids(catalogDb.asset.rows)).toEqual([assetId]);
    expect(communityDb.review.rows).toHaveLength(1);

    expect((await remove(userId, admin)).status).toBe(204);
    expect(ids(identityDb.user.rows)).not.toContain(userId);
    expect(catalogDb.asset.rows).toEqual([]);
    expect(communityDb.review.rows).toEqual([]);
  });

  it('TC-US8-07b: the catalog delete fails after community → 502; a retry still finds the assets and finishes', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    const assetId = seedAsset(userId);
    seedCollection(seedUser('USER', 'ACTIVE'), [assetId]);
    catalogDb.asset.failNext('deleteMany');

    expect((await remove(userId, admin)).status).toBe(502);
    expect(ids(identityDb.user.rows)).toContain(userId);
    expect(ids(catalogDb.asset.rows)).toEqual([assetId]);

    expect((await remove(userId, admin)).status).toBe(204);
    expect(catalogDb.asset.rows).toEqual([]);
    expect(communityDb.collectionAsset.rows).toEqual([]);
  });

  it('TC-US8-08: catalog or community down → 503, the account is not deleted', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    for (const down of ['catalogUrl', 'communityUrl'] as const) {
      testEnv[down] = 'http://127.0.0.1:1';
      const response = await remove(userId, admin);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: CONTENT_FAILED });
      testEnv.catalogUrl = catalog.url;
      testEnv.communityUrl = community.url;
    }
    expect(ids(identityDb.user.rows)).toContain(userId);
  });

  it('TC-US8-09: the audit log cannot be written → 500 and the account is not deleted', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    identityDb.auditLog.failNext('create');
    const response = await remove(userId, admin);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Writing to the audit log failed; the account was not deleted.' });
    expect(ids(identityDb.user.rows)).toContain(userId);
  });

  it('TC-US8-10: an S3 file that cannot be deleted is only logged → 204', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    seedAsset(userId, 'previews/x');
    storage.remove.mockRejectedValueOnce(new Error('S3 down (test)'));
    expect((await remove(userId, admin)).status).toBe(204);
    expect(catalogDb.asset.rows).toEqual([]);
  });

  it('TC-US8-11: the internal routes need the internal key', async () => {
    const userId = randomUUID();
    const calls = [
      request(catalog.url, `/internal/users/${userId}/assets`),
      request(catalog.url, `/internal/users/${userId}/assets`, { method: 'DELETE' }),
      request(community.url, `/internal/users/${userId}`, { method: 'DELETE' }),
    ];
    for (const response of await Promise.all(calls)) expect(response.status).toBe(401);
  });

  it('TC-US8-12: community refuses invalid assetIds → 400', async () => {
    const response = await request(community.url, `/internal/users/${randomUUID()}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Key': testEnv.internalKey },
      body: JSON.stringify({ assetIds: ['nope'] }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: '"assetIds" must be an array of UUIDs' });
  });
});
