import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from '../../catalog/test/helpers/http';
import { cookieFor } from './helpers/us11-data';

// In-memory doubles for the database and external services; the actual Express app,
// authentication middleware, controller, and ReviewModel are exercised over HTTP.
type StoredReview = {
  id: string; assetId: string; authorId: string; rating: number;
  comment: string | null; createdAt: Date;
};
const state = vi.hoisted(() => ({
  reviews: [] as StoredReview[],
  assets: new Map<string, { id: string; name: string; ownerId: string | null; type: string }>(),
  suspended: new Set<string>(),
}));

vi.mock('../src/config/env', async () => ({
  env: (await import('./helpers/us11-data.js')).testEnv,
}));
vi.mock('../src/clients/catalog.client', () => ({
  CatalogClient: {
    assetSummaries: vi.fn(async (ids: string[]) => new Map(ids.flatMap((id) => {
      const asset = state.assets.get(id);
      return asset ? [[id, asset] as const] : [];
    }))),
  },
}));
vi.mock('../src/clients/identity.client', () => ({
  IdentityClient: {
    status: vi.fn(async (id: string) => (state.suspended.has(id) ? 'SUSPENDED' : 'ACTIVE')),
    usernames: vi.fn(async (ids: (string | null)[]) => new Map(
      ids.filter((id): id is string => id !== null).map((id) => [id, `user-${id.slice(0, 8)}`]),
    )),
  },
}));
vi.mock('../src/db/prisma', async () => {
  const { Prisma } = await import('../src/generated/prisma/client.js');
  return {
    prisma: {
      review: {
        create: vi.fn(async ({ data }: { data: Omit<StoredReview, 'id' | 'createdAt'> }) => {
          if (state.reviews.some((row) => row.authorId === data.authorId && row.assetId === data.assetId)) {
            throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
              code: 'P2002', clientVersion: 'test',
            });
          }
          const review: StoredReview = { ...data, id: randomUUID(), createdAt: new Date() };
          state.reviews.push(review);
          return { ...review };
        }),
        aggregate: vi.fn(async ({ where }: { where: { assetId: string } }) => {
          const rows = state.reviews.filter((review) => review.assetId === where.assetId);
          return {
            _avg: { rating: rows.length ? rows.reduce((sum, row) => sum + row.rating, 0) / rows.length : null },
            _count: { _all: rows.length },
          };
        }),
        findMany: vi.fn(async ({ where, skip = 0, take = 20 }: {
          where: { assetId: string }; skip?: number; take?: number;
        }) => state.reviews.filter((row) => row.assetId === where.assetId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
          .slice(skip, skip + take).map((row) => ({ ...row }))),
        count: vi.fn(async ({ where }: { where: { assetId: string } }) =>
          state.reviews.filter((review) => review.assetId === where.assetId).length),
      },
      $transaction: vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations)),
    },
  };
});

import { app } from '../src/app';

describe('US-4 — own asset, duplicate review, and rating boundaries', () => {
  let server: Awaited<ReturnType<typeof serve>>;
  let assetId: string;
  let ownerId: string;
  let reviewerId: string;
  let ownerCookie: string;
  let reviewerCookie: string;

  beforeAll(async () => { server = await serve(app); });
  afterAll(async () => { if (server) await close(server.server); });

  beforeEach(async () => {
    vi.clearAllMocks();
    state.reviews.length = 0;
    state.assets.clear();
    state.suspended.clear();
    assetId = randomUUID();
    ownerId = randomUUID();
    reviewerId = randomUUID();
    state.assets.set(assetId, { id: assetId, name: 'Published test asset', ownerId, type: '3d' });
    ownerCookie = await cookieFor(ownerId, 'USER');
    reviewerCookie = await cookieFor(reviewerId, 'USER');
  });

  function post(body: unknown, cookie?: string, targetAssetId = assetId) {
    return request(server.url, `/api/assets/${targetAssetId}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
  }
  function list(targetAssetId = assetId) {
    return request(server.url, `/api/assets/${targetAssetId}/reviews`);
  }

  it('TC-US4-01: another user creates a review (201) with author, timestamp, and average', async () => {
    const start = Date.now();
    const response = await post({ rating: 4, comment: 'Useful asset' }, reviewerCookie);
    expect(response.status).toBe(201);
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ assetId, authorId: reviewerId, rating: 4,
      comment: 'Useful asset', averageRating: 4, reviewCount: 1 });
    expect(typeof body.id).toBe('string');
    expect(new Date(body.createdAt as string).getTime()).toBeGreaterThanOrEqual(start);
    expect(new Date(body.createdAt as string).getTime()).toBeLessThanOrEqual(Date.now());
    expect(state.reviews).toHaveLength(1);
  });

  it('TC-US4-02: the asset owner cannot review their own asset (403), no write', async () => {
    const response = await post({ rating: 5, comment: 'Self review' }, ownerCookie);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'You cannot review your own asset' });
    expect(state.reviews).toHaveLength(0);
  });

  it('TC-US4-03: a second review for the same user and asset returns 409, first review unchanged', async () => {
    expect((await post({ rating: 5, comment: 'First review' }, reviewerCookie)).status).toBe(201);
    const first = { ...state.reviews[0]! };
    const second = await post({ rating: 1, comment: 'Trying to change it' }, reviewerCookie);
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: 'You have already reviewed this asset' });
    expect(state.reviews).toEqual([first]);
  });

  it('TC-US4-09: a suspended user cannot create a review (403), no write', async () => {
    state.suspended.add(reviewerId);
    const response = await post({ rating: 5, comment: 'Suspended review' }, reviewerCookie);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'User account is suspended.' });
    expect(state.reviews).toHaveLength(0);
  });

  it.each([0, -1, 6, 100, 1.5, 4.5, '5', null, undefined])(
    'TC-US4-04: invalid rating %s returns 400 without creating a review', async (rating) => {
      const response = await post({ rating, comment: 'Invalid' }, reviewerCookie);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: '"rating" must be a whole number from 1 to 5' });
      expect(state.reviews).toHaveLength(0);
    },
  );

  it.each([1, 5])('TC-US4-05: boundary rating %s is accepted (201)', async (rating) => {
    const response = await post({ rating, comment: 'Boundary case' }, reviewerCookie);
    expect(response.status).toBe(201);
    expect((await response.json() as { rating: number }).rating).toBe(rating);
  });

  it('TC-US4-06: a guest cannot submit a review (401)', async () => {
    const response = await post({ rating: 3, comment: 'Guest' });
    expect(response.status).toBe(401);
    expect(state.reviews).toHaveLength(0);
  });

  it('TC-US4-07: unknown asset cannot be reviewed (404)', async () => {
    const response = await post({ rating: 3 }, reviewerCookie, randomUUID());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Asset not found' });
    expect(state.reviews).toHaveLength(0);
  });

  it('TC-US4-08: review is shown in public list and average updates across independent reviewers', async () => {
    const secondUserId = randomUUID();
    const secondCookie = await cookieFor(secondUserId, 'USER');
    const first = await post({ rating: 2, comment: 'Good' }, reviewerCookie);
    expect(first.status).toBe(201);
    const second = await post({ rating: 5, comment: 'Excellent' }, secondCookie);
    expect(second.status).toBe(201);
    const secondBody = await second.json() as { averageRating: number; reviewCount: number };
    expect(secondBody.averageRating).toBe(3.5); // (2 + 5) / 2
    expect(secondBody.reviewCount).toBe(2);
    const listing = await list();
    expect(listing.status).toBe(200);
    const page = await listing.json() as { itemList: Array<{ rating: number; comment: string }>; pageInfo: { total: number } };
    expect(page.pageInfo.total).toBe(2);
    expect(page.itemList).toHaveLength(2);
    expect(page.itemList.map((item) => item.rating).sort()).toEqual([2, 5]);
    expect(page.itemList.map((item) => item.comment).sort()).toEqual(['Excellent', 'Good']);
  });
});
