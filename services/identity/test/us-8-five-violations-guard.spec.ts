import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from './helpers/http';
import { cookie, token } from './helpers/fixtures';
import {
  catalogDb, communityDb, identityDb, ids, resetAll, seedAsset,
  seedUser, testEnv,
} from './helpers/us8-data';

// Exercise the actual identity, catalog and community HTTP applications.
// Their external persistence and S3 are provided by the existing US-8 fixtures.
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

describe('US-8 — admin deletes only suspended users with five confirmed violations', () => {
  let identity: Awaited<ReturnType<typeof serve>>;
  let catalog: Awaited<ReturnType<typeof serve>>;
  let community: Awaited<ReturnType<typeof serve>>;
  let adminId: string;
  let adminCookie: string;

  beforeAll(async () => {
    [identity, catalog, community] = await Promise.all([
      serve(identityApp), serve(catalogApp), serve(communityApp),
    ]);
    testEnv.identityUrl = identity.url;
  });

  afterAll(async () => {
    await Promise.all([identity, catalog, community].filter(Boolean).map((s) => close(s.server)));
  });

  beforeEach(async () => {
    resetAll();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    testEnv.catalogUrl = catalog.url;
    testEnv.communityUrl = community.url;
    adminId = seedUser('ADMIN', 'ACTIVE');
    adminCookie = cookie(await token({ sub: adminId, role: 'ADMIN' }));
  });

  function setViolations(userId: string, count: number) {
    const user = identityDb.user.rows.find((row) => row.id === userId);
    if (!user) throw new Error('Fixture user not found');
    user.confirmedViolations = count;
  }

  function remove(userId: string, session?: string) {
    return request(identity.url, `/api/users/${userId}`, {
      method: 'DELETE',
      headers: session ? { Cookie: session } : {},
    });
  }

  it('TC-US8-G01: suspended user with exactly five violations is deleted (204) and audited', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    setViolations(userId, 5);
    const assetId = seedAsset(userId);

    const response = await remove(userId, adminCookie);
    expect(response.status).toBe(204);
    expect(ids(identityDb.user.rows)).not.toContain(userId);
    expect(ids(catalogDb.asset.rows)).not.toContain(assetId);
    expect(identityDb.auditLog.rows).toContainEqual(expect.objectContaining({
      action: 'userDeleted', objectId: userId, actorId: adminId,
    }));
  });

  // KNOWN DEFECT on main: UserController.remove/UserModel.delete check SUSPENDED
  // but NOT confirmedViolations >= 5. Keep as expected failure to avoid silently
  // treating a known requirement gap as a passing assertion; remove `.fails` after fix.
  it.fails('TC-US8-G02 [KNOWN DEFECT]: suspended user with FOUR violations must not be deleted (409)', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    setViolations(userId, 4);
    seedAsset(userId);

    const response = await remove(userId, adminCookie);
    expect(response.status).toBe(409);
    expect(ids(identityDb.user.rows)).toContain(userId);
    expect(catalogDb.asset.rows).toHaveLength(1);
    expect(identityDb.auditLog.rows).toHaveLength(0);
  });

  it.fails('TC-US8-G03 [KNOWN DEFECT]: suspended user with ZERO violations must not be deleted (409)', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    setViolations(userId, 0);

    const response = await remove(userId, adminCookie);
    expect(response.status).toBe(409);
    expect(ids(identityDb.user.rows)).toContain(userId);
    expect(identityDb.auditLog.rows).toHaveLength(0);
  });

  it('TC-US8-G04: ACTIVE user with five violations cannot be deleted (409)', async () => {
    const userId = seedUser('USER', 'ACTIVE');
    setViolations(userId, 5);

    const response = await remove(userId, adminCookie);
    expect(response.status).toBe(409);
    expect(ids(identityDb.user.rows)).toContain(userId);
    expect(identityDb.auditLog.rows).toHaveLength(0);
  });

  it('TC-US8-G05: non-admin cannot delete an eligible user (403)', async () => {
    const userId = seedUser('USER', 'SUSPENDED');
    const otherId = seedUser('USER', 'ACTIVE');
    const otherCookie = cookie(await token({ sub: otherId, role: 'USER' }));

    const response = await remove(userId, otherCookie);
    expect(response.status).toBe(403);
    expect(ids(identityDb.user.rows)).toContain(userId);
  });

  it('TC-US8-G06: guest cannot delete an eligible user (401)', async () => {
    const userId = seedUser('USER', 'SUSPENDED');

    const response = await remove(userId);
    expect(response.status).toBe(401);
    expect(ids(identityDb.user.rows)).toContain(userId);
  });

  it('TC-US8-G07: even a suspended ADMIN with five violations cannot be deleted (403)', async () => {
    const userId = seedUser('ADMIN', 'SUSPENDED');
    setViolations(userId, 5);

    const response = await remove(userId, adminCookie);
    expect(response.status).toBe(403);
    expect(ids(identityDb.user.rows)).toContain(userId);
  });
});
