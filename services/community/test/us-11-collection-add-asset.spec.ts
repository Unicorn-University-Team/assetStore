import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@assetstore/shared';
import { close, request, serve } from '../../catalog/test/helpers/http';
import { catalogAssets, catalogClient, collections, communityPrisma, cookieFor, links, seedAsset, seedCollection } from './helpers/us11-data';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/us11-data.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/us11-data.js')).communityPrisma }));
vi.mock('../src/clients/catalog.client', async () => ({ CatalogClient: (await import('./helpers/us11-data.js')).catalogClient }));

import { app } from '../src/app';

describe('US-11 — add an asset into own collection (AM collection/addAsset)', () => {
  let community: Awaited<ReturnType<typeof serve>>;
  let ownerId: string;
  let owner: string;

  beforeAll(async () => { community = await serve(app); });
  afterAll(async () => { if (community) await close(community.server); });

  beforeEach(async () => {
    vi.clearAllMocks();
    collections.clear();
    links.length = 0;
    catalogAssets.clear();
    ownerId = randomUUID();
    owner = await cookieFor(ownerId, 'USER');
  });

  function add(collectionId: string, body: unknown, cookie?: string) {
    return request(community.url, `/api/collections/${collectionId}/assets`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
  }

  it('TC-US11-01: the owner adds an asset → 201 with the collection and the asset', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Medieval house pack', '3d');
    const response = await add(collection.id, { assetId }, owner);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: collection.id, ownerId, name: collection.name, description: collection.description, createdAt: expect.any(String),
      assetList: [{ id: assetId, name: 'Medieval house pack', type: '3d' }],
    });
    expect(links).toEqual([expect.objectContaining({ collectionId: collection.id, assetId })]);
  });

  it('TC-US11-02: a second asset → 201 with both, in the order they were added', async () => {
    const collection = seedCollection(ownerId);
    const first = seedAsset('First', 'sound');
    const second = seedAsset('Second', 'map');
    expect((await add(collection.id, { assetId: first }, owner)).status).toBe(201);
    const response = await add(collection.id, { assetId: second }, owner);
    expect(response.status).toBe(201);
    expect((await response.json() as { assetList: unknown[] }).assetList).toEqual([
      { id: first, name: 'First', type: 'sound' }, { id: second, name: 'Second', type: 'map' },
    ]);
  });

  it('TC-US11-03: the same asset again → 409 and no second link', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Once');
    await add(collection.id, { assetId }, owner);
    const response = await add(collection.id, { assetId }, owner);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'The asset is already in the collection' });
    expect(links).toHaveLength(1);
  });

  it('TC-US11-04: two requests at the same time → the primary key keeps one link (409 for the second)', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Race');
    // Both requests see an empty collection, then race on create.
    communityPrisma.collectionAsset.findMany.mockResolvedValue([]);
    const statuses = (await Promise.all([add(collection.id, { assetId }, owner), add(collection.id, { assetId }, owner)]))
      .map((response) => response.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(links).toHaveLength(1);
  });

  it('TC-US11-05: another user and an admin who is not the owner → 403, nothing added', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Foreign');
    for (const cookie of [await cookieFor(randomUUID(), 'USER'), await cookieFor(randomUUID(), 'ADMIN')]) {
      const response = await add(collection.id, { assetId }, cookie);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'Only the owner can change the collection' });
    }
    expect(links).toEqual([]);
    // The owner is checked before the asset: nothing about the asset is asked for a foreign collection.
    expect(catalogClient.assetSummaries).not.toHaveBeenCalled();
  });

  it('TC-US11-06: unknown collection or unknown asset → 404', async () => {
    const assetId = seedAsset('Exists');
    const noCollection = await add(randomUUID(), { assetId }, owner);
    expect(noCollection.status).toBe(404);
    expect(await noCollection.json()).toEqual({ error: 'Collection does not exist' });
    const collection = seedCollection(ownerId);
    const noAsset = await add(collection.id, { assetId: randomUUID() }, owner);
    expect(noAsset.status).toBe(404);
    expect(await noAsset.json()).toEqual({ error: 'Asset does not exist' });
    expect(links).toEqual([]);
  });

  it('TC-US11-07: malformed ids → 400, without login → 401', async () => {
    const collection = seedCollection(ownerId);
    const assetId = seedAsset('Valid');
    expect((await add(collection.id, { assetId: 'nope' }, owner)).status).toBe(400);
    expect((await add(collection.id, {}, owner)).status).toBe(400);
    expect((await add('nope', { assetId }, owner)).status).toBe(400);
    expect((await add(collection.id, { assetId })).status).toBe(401);
    expect(links).toEqual([]);
  });

  it('TC-US11-08: a full collection (1000 assets) → 409', async () => {
    const collection = seedCollection(ownerId);
    communityPrisma.collectionAsset.findMany.mockResolvedValueOnce(Array.from({ length: 1000 }, () => ({ assetId: randomUUID() })));
    const response = await add(collection.id, { assetId: seedAsset('One too many') }, owner);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'A collection can have at most 1000 assets' });
    expect(communityPrisma.collectionAsset.create).not.toHaveBeenCalled();
  });

  it('TC-US11-09: catalog unavailable → 503, nothing added', async () => {
    const collection = seedCollection(ownerId);
    catalogClient.assetSummaries.mockRejectedValueOnce(new HttpError(503, 'A required service is unavailable, try again later'));
    const response = await add(collection.id, { assetId: randomUUID() }, owner);
    expect(response.status).toBe(503);
    expect(links).toEqual([]);
  });
});
