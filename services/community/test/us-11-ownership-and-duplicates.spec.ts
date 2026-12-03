import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from '../../catalog/test/helpers/http';
import {
  catalogAssets, catalogClient, collections, communityPrisma, cookieFor, links,
  seedAsset, seedCollection,
} from './helpers/us11-data';

// Supplementary US-11 coverage: keep production routes, JWT authentication,
// controllers and models. Replace only external services and persistence.
// Reuse the team's US-11 fixtures rather than duplicating helper files.
vi.mock('../src/config/env', async () => ({
  env: (await import('./helpers/us11-data.js')).testEnv,
}));
vi.mock('../src/clients/catalog.client', async () => ({
  CatalogClient: (await import('./helpers/us11-data.js')).catalogClient,
}));

// The production collection detail route also uses Prisma count and paginated
// relation reads. Extend the existing in-memory double without changing it.
vi.mock('../src/db/prisma', async () => ({
  prisma: (await import('./helpers/us11-data.js')).communityPrisma,
}));

import { app } from '../src/app';

describe('US-11 — duplicate links and foreign collection access (regression)', () => {
  let community: Awaited<ReturnType<typeof serve>>;
  let ownerId: string;
  let foreignId: string;
  let ownerCookie: string;
  let foreignCookie: string;
  let foreignAdminCookie: string;

  beforeAll(async () => { community = await serve(app); });
  afterAll(async () => { if (community) await close(community.server); });

  beforeEach(async () => {
    vi.clearAllMocks();
    // The team fixture already models adds. Extend it to model a collection
    // detail read and the number of linked assets for this regression suite.
    communityPrisma.collection.findUnique.mockImplementation(async ({ where, include }: {
      where: { id: string };
      include?: { assets?: { skip?: number; take?: number } };
    }) => {
      const collection = collections.get(where.id);
      if (!collection) return null;
      if (!include?.assets) return { ...collection };
      const rows = links
        .filter((link) => link.collectionId === where.id)
        .sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime() || a.assetId.localeCompare(b.assetId));
      const { skip = 0, take = 20 } = include.assets;
      return { ...collection, assets: rows.slice(skip, skip + take).map((link) => ({ ...link })) };
    });
    Object.assign(communityPrisma.collectionAsset, {
      count: vi.fn(async ({ where }: { where: { collectionId: string } }) =>
        links.filter((link) => link.collectionId === where.collectionId).length),
    });
    collections.clear();
    links.length = 0;
    catalogAssets.clear();
    ownerId = randomUUID();
    foreignId = randomUUID();
    ownerCookie = await cookieFor(ownerId, 'USER');
    foreignCookie = await cookieFor(foreignId, 'USER');
    foreignAdminCookie = await cookieFor(randomUUID(), 'ADMIN');
  });

  function add(collectionId: string, assetId: string, cookie?: string) {
    return request(community.url, `/api/collections/${collectionId}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ assetId }),
    });
  }

  function get(collectionId: string, cookie?: string) {
    return request(community.url, `/api/collections/${collectionId}`, {
      headers: cookie ? { Cookie: cookie } : {},
    });
  }

  it('TC-US11-R01: duplicate POST returns 409, preserves original link and collection', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Original');
    expect((await add(collection.id, assetId, ownerCookie)).status).toBe(201);
    const initialLink = { ...links[0]! };
    communityPrisma.collectionAsset.create.mockClear();

    const response = await add(collection.id, assetId, ownerCookie);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'The asset is already in the collection' });
    expect(links).toEqual([initialLink]);
    expect(communityPrisma.collectionAsset.create).not.toHaveBeenCalled();
    const view = await get(collection.id, ownerCookie);
    expect(view.status).toBe(200);
    expect(await view.json()).toMatchObject({ assetList: [{ id: assetId, name: 'Original' }], pageInfo: { total: 1 } });
  });

  it('TC-US11-R02: non-owner cannot add to a populated foreign collection (403)', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Already stored');
    expect((await add(collection.id, assetId, ownerCookie)).status).toBe(201);
    const before = links.map((link) => ({ ...link }));
    catalogClient.assetSummaries.mockClear();
    communityPrisma.collectionAsset.create.mockClear();

    const response = await add(collection.id, seedAsset('Foreign attempt'), foreignCookie);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Only the owner can change the collection' });
    expect(links).toEqual(before);
    expect(communityPrisma.collectionAsset.create).not.toHaveBeenCalled();
    expect(catalogClient.assetSummaries).not.toHaveBeenCalled();
  });

  it('TC-US11-R03: non-owner cannot probe whether a link already exists (403 before duplicate check)', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Private link');
    expect((await add(collection.id, assetId, ownerCookie)).status).toBe(201);
    communityPrisma.collectionAsset.findMany.mockClear();

    const response = await add(collection.id, assetId, foreignCookie);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Only the owner can change the collection' });
    expect(communityPrisma.collectionAsset.findMany).not.toHaveBeenCalled();
    expect(links).toHaveLength(1);
  });

  it('TC-US11-R04: non-owner cannot read foreign collection details (403)', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Private preview');
    expect((await add(collection.id, assetId, ownerCookie)).status).toBe(201);
    catalogClient.assetSummaries.mockClear();

    const forbidden = await get(collection.id, foreignCookie);
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: 'user is not a collection owner.' });
    expect(catalogClient.assetSummaries).not.toHaveBeenCalled();

    const allowed = await get(collection.id, ownerCookie);
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({
      id: collection.id, ownerId,
      assetList: [{ id: assetId, name: 'Private preview', type: '3d' }],
      pageInfo: { total: 1 },
    });
  });

  it('TC-US11-R05: non-owner ADMIN cannot read or change a foreign collection (403)', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Admin restricted');
    const readResponse = await get(collection.id, foreignAdminCookie);
    expect(readResponse.status).toBe(403);
    expect((await readResponse.json() as { error: string }).error).toBe('user is not a collection owner.');

    const writeResponse = await add(collection.id, assetId, foreignAdminCookie);
    expect(writeResponse.status).toBe(403);
    expect(await writeResponse.json()).toEqual({ error: 'Only the owner can change the collection' });
    expect(links).toEqual([]);
  });

  it('TC-US11-R06: a guest cannot read or add to another user’s collection (401)', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Guest restricted');
    for (const response of [await get(collection.id), await add(collection.id, assetId)]) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'Authentication required.' });
    }
    expect(links).toHaveLength(0);
  });

  it('TC-US11-R07: same asset can be linked once to EACH of two collections owned by the user', async () => {
    const first = seedCollection(ownerId);
    const second = seedCollection(ownerId);
    const assetId = seedAsset('Shared across games');
    expect((await add(first.id, assetId, ownerCookie)).status).toBe(201);
    expect((await add(second.id, assetId, ownerCookie)).status).toBe(201);
    expect(links).toHaveLength(2);
    expect(new Set(links.map((link) => link.collectionId)).size).toBe(2);
    expect((await add(first.id, assetId, ownerCookie)).status).toBe(409);
    expect((await add(second.id, assetId, ownerCookie)).status).toBe(409);
    expect(links).toHaveLength(2);
  });
});
