import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from '../../catalog/test/helpers/http';
import { cookieFor } from './helpers/us6-data';
import { assets, catalogClient, identityClient, outage, reports, seedReport, users } from './helpers/report-view-data';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/report-view-data.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/report-view-data.js')).communityPrisma }));
vi.mock('../src/clients/identity.client', async () => ({ IdentityClient: (await import('./helpers/report-view-data.js')).identityClient }));
vi.mock('../src/clients/catalog.client', async () => ({ CatalogClient: (await import('./helpers/report-view-data.js')).catalogClient }));

import { app } from '../src/app';

describe('report/list and report/get — user names, owner status and assetExists for the admin pages', () => {
  let community: Awaited<ReturnType<typeof serve>>;
  let admin: string;
  let ownerId: string;
  let authorId: string;

  beforeAll(async () => { community = await serve(app); });
  afterAll(async () => { if (community) await close(community.server); });

  beforeEach(async () => {
    vi.clearAllMocks();
    reports.clear();
    users.clear();
    assets.clear();
    outage.identity = false;
    outage.catalog = false;
    admin = await cookieFor(randomUUID(), 'ADMIN');
    ownerId = randomUUID();
    authorId = randomUUID();
    users.set(ownerId, { username: 'pixel_smith', status: 'ACTIVE' });
    users.set(authorId, { username: 'eva.dvorak', status: 'ACTIVE' });
  });

  async function get(path: string) {
    const response = await request(community.url, path, { headers: { Cookie: admin } });
    return { status: response.status, body: (await response.json()) as { itemList: Record<string, unknown>[] } & Record<string, unknown> };
  }

  it('report/list: every item has the names of the asset owner and the author, in one identity call', async () => {
    const first = seedReport({ assetOwnerId: ownerId, authorId });
    const second = seedReport({ assetOwnerId: ownerId, authorId: randomUUID() });
    const { status, body } = await get('/api/reports?status=open');
    expect(status).toBe(200);
    expect(body.itemList).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: first.id, assetOwnerName: 'pixel_smith', authorName: 'eva.dvorak' }),
      // The author is not known to identity (deleted account): null, the list still works.
      expect.objectContaining({ id: second.id, assetOwnerName: 'pixel_smith', authorName: null }),
    ]));
    expect(identityClient.usernames).toHaveBeenCalledTimes(1);
  });

  it('report/list: identity down -> names are null, the list is still returned', async () => {
    seedReport({ assetOwnerId: ownerId, authorId });
    outage.identity = true;
    const { status, body } = await get('/api/reports?status=open');
    expect(status).toBe(200);
    expect(body.itemList[0]).toMatchObject({ assetOwnerName: null, authorName: null });
  });

  it('report/get: names, owner status and assetExists (AM report/get steps 3 and 4)', async () => {
    const report = seedReport({ assetOwnerId: ownerId, authorId });
    assets.add(report.assetId!);
    users.set(ownerId, { username: 'pixel_smith', status: 'SUSPENDED' });
    const { status, body } = await get(`/api/reports/${report.id}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      id: report.id, assetOwnerId: ownerId, assetOwnerName: 'pixel_smith', authorId, authorName: 'eva.dvorak',
      assetOwnerStatus: 'SUSPENDED', assetExists: true,
    });
  });

  it('report/get: the asset was deleted (resolved report kept as history) -> assetExists false, catalog not asked', async () => {
    const report = seedReport({ assetId: null, assetOwnerId: ownerId, authorId, status: 'resolved' });
    const { status, body } = await get(`/api/reports/${report.id}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ assetId: null, assetExists: false, assetOwnerStatus: 'ACTIVE' });
    expect(catalogClient.assetExists).not.toHaveBeenCalled();
  });

  it('report/get: the asset is gone from catalog and the owner was deleted -> false and null', async () => {
    const report = seedReport({ assetOwnerId: randomUUID(), authorId });
    const { body } = await get(`/api/reports/${report.id}`);
    expect(body).toMatchObject({ assetExists: false, assetOwnerStatus: null, assetOwnerName: null });
  });

  it('report/get: identity or catalog down -> 503 (AM identityCallFailed / catalogCallFailed)', async () => {
    const report = seedReport({ assetOwnerId: ownerId, authorId });
    outage.identity = true;
    expect((await get(`/api/reports/${report.id}`)).status).toBe(503);
    outage.identity = false;
    outage.catalog = true;
    expect((await get(`/api/reports/${report.id}`)).status).toBe(503);
  });

  it('report/get: unknown report 404 without asking the other services', async () => {
    expect((await get(`/api/reports/${randomUUID()}`)).status).toBe(404);
    expect(identityClient.status).not.toHaveBeenCalled();
    expect(catalogClient.assetExists).not.toHaveBeenCalled();
  });
});
