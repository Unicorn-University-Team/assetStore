import { randomUUID } from 'node:crypto';
import { SignJWT, importPKCS8 } from 'jose';
import { vi } from 'vitest';
import { Prisma, type Collection, type CollectionAsset } from '../../src/generated/prisma/client';
import { testEnv as authEnv } from '../../../catalog/test/helpers/test-data';

// US-11 collection/addAsset: community runs for real; its database and the catalog service are test doubles.
export const testEnv = { ...authEnv, identityUrl: 'http://127.0.0.1:1', catalogUrl: 'http://127.0.0.1:1' };

export const collections = new Map<string, Collection>();
export const links: CollectionAsset[] = [];
// Assets that exist in the catalog double: id -> name and type.
export const catalogAssets = new Map<string, { name: string; type: string }>();

export function seedCollection(ownerId: string): Collection {
  const row: Collection = {
    id: randomUUID(), ownerId, name: 'US-11 collection', description: 'For one game', createdAt: new Date(), updatedAt: new Date(),
  };
  collections.set(row.id, row);
  return { ...row };
}

export function seedAsset(name: string, type = '3d'): string {
  const id = randomUUID();
  catalogAssets.set(id, { name, type });
  return id;
}

export const communityPrisma = {
  collection: {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
      const row = collections.get(where.id);
      return row ? { ...row } : null;
    }),
  },
  collectionAsset: {
    findMany: vi.fn(async ({ where }: { where: { collectionId: string } }) =>
      links.filter((link) => link.collectionId === where.collectionId).map((link) => ({ assetId: link.assetId }))),
    // The primary key (collectionId, assetId) refuses a second link, like the database.
    create: vi.fn(async ({ data }: { data: { collectionId: string; assetId: string } }) => {
      if (links.some((link) => link.collectionId === data.collectionId && link.assetId === data.assetId)) {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
      }
      const row: CollectionAsset = { ...data, addedAt: new Date() };
      links.push(row);
      return { ...row };
    }),
  },
};

export const catalogClient = {
  assetSummaries: vi.fn(async (ids: string[]) => new Map(ids
    .filter((id) => catalogAssets.has(id))
    .map((id) => [id, { id, ownerId: null, ...catalogAssets.get(id)! }]))),
};

export async function cookieFor(userId: string, role: 'USER' | 'ADMIN'): Promise<string> {
  const key = await importPKCS8(Buffer.from(testEnv.jwtPrivateKey, 'base64').toString('utf8'), 'RS256');
  const token = await new SignJWT({ role }).setProtectedHeader({ alg: 'RS256' }).setSubject(userId)
    .setIssuedAt().setExpirationTime('5m').sign(key);
  return `access_token=${token}`;
}
