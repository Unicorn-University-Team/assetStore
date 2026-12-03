import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { Prisma, type Report } from '../../src/generated/prisma/client';

// Isolated test doubles: no real PostgreSQL, catalog service, or identity service.
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const privateKeyPem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
export const testEnv = {
  nodeEnv: 'test',
  port: 0,
  databaseUrl: 'postgresql://unused:unused@127.0.0.1:1/us5_unused',
  catalogUrl: 'http://127.0.0.1:1',
  identityUrl: 'http://127.0.0.1:1',
  internalKey: 'us5-test-only',
  jwtPublicKey: Buffer.from(keys.publicKey.export({ type: 'spki', format: 'pem' })).toString('base64'),
};

export type TestAssetSummary = { id: string; name: string; ownerId: string | null; type: string };
export const assetSummaries = new Map<string, TestAssetSummary>();
export const userStatuses = new Map<string, 'ACTIVE' | 'SUSPENDED'>();
export const reports = new Map<string, Report>();

const constraintName = 'report_one_open_per_author_asset';
function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(
    'Unique constraint failed on the fields: (`author_id`,`asset_id`)',
    { code: 'P2002', clientVersion: Prisma.prismaVersion.client, meta: { target: constraintName } },
  );
}

export const communityPrisma = {
  report: {
    create: vi.fn(async ({ data }: { data: {
      assetId: string; assetName: string; assetOwnerId: string; authorId: string; reason: string;
    } }) => {
      // Mirror the production PostgreSQL partial unique index: only OPEN reports conflict.
      if ([...reports.values()].some((item) =>
        item.authorId === data.authorId && item.assetId === data.assetId && item.status === 'open')) {
        throw uniqueViolation();
      }
      const row: Report = {
        ...data, id: randomUUID(), status: 'open', createdAt: new Date(),
        decidedById: null, decidedAt: null,
      };
      reports.set(row.id, row);
      return { ...row };
    }),
    findMany: vi.fn(async ({ where, skip = 0, take = 20 }: {
      where: { status?: string; assetOwnerId?: string };
      orderBy?: unknown; skip?: number; take?: number;
    }) => {
      const rows = [...reports.values()].filter((item) =>
        (!where.status || item.status === where.status) &&
        (!where.assetOwnerId || item.assetOwnerId === where.assetOwnerId));
      rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      return rows.slice(skip, skip + take).map((r) => ({ ...r }));
    }),
    count: vi.fn(async ({ where }: { where: { status?: string; assetOwnerId?: string } }) =>
      [...reports.values()].filter((item) =>
        (!where.status || item.status === where.status) &&
        (!where.assetOwnerId || item.assetOwnerId === where.assetOwnerId)).length),
  },
  // list() uses prisma.$transaction([findMany, count]); real ReportModel remains in use.
  $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
};

export const catalogClient = {
  assetSummaries: vi.fn(async (ids: string[]) => new Map(
    ids.flatMap((id) => {
      const asset = assetSummaries.get(id);
      return asset ? [[id, { ...asset }] as const] : [];
    }),
  )),
};

export const identityClient = {
  status: vi.fn(async (id: string) => userStatuses.get(id) ?? null),
  usernames: vi.fn(async (_ids: (string | null)[]) => new Map<string, string>()),
};

export function seedAsset(ownerId: string): TestAssetSummary {
  const asset = { id: randomUUID(), name: 'US-5 example asset', ownerId, type: '2d' };
  assetSummaries.set(asset.id, asset);
  return { ...asset };
}
