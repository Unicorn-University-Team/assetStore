import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { testEnv as fixturesEnv } from './fixtures';

// US-8 user/delete: identity, catalog and community run for real and call each other over HTTP (callService);
// their databases and S3 are in-memory doubles. One env object for all three; the URLs are set once they listen.
export const testEnv = { ...fixturesEnv, identityUrl: '', catalogUrl: '', communityUrl: '' };

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

// Enough of Prisma's where for these tests: equality, { in: [...] } and numeric { gte: ... }.
function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, condition]) =>
    condition !== null && typeof condition === 'object' && 'in' in condition
      ? (condition.in as unknown[]).includes(row[key])
      : condition !== null && typeof condition === 'object' && 'gte' in condition
        ? typeof row[key] === 'number' && (row[key] as number) >= (condition.gte as number)
        : row[key] === condition);
}

function pick(row: Row, select?: Record<string, boolean>): Row {
  return select ? Object.fromEntries(Object.entries(row).filter(([key]) => select[key])) : { ...row };
}

// A table: rows plus the Prisma methods the code under test uses. failNext makes the next call of a method throw.
function table(name: string) {
  const rows: Row[] = [];
  const failing = new Set<string>();
  const guard = (method: string) => {
    if (failing.delete(method)) throw new Error(`${name}.${method} failed (test)`);
  };
  return {
    rows,
    failNext(method: string) { failing.add(method); },
    findUnique: vi.fn(async ({ where, select }: { where: Where; select?: Record<string, boolean> }) => {
      guard('findUnique');
      const row = rows.find((candidate) => matches(candidate, where));
      return row ? pick(row, select) : null;
    }),
    findMany: vi.fn(async ({ where, select }: { where?: Where; select?: Record<string, boolean> } = {}) => {
      guard('findMany');
      return rows.filter((row) => matches(row, where)).map((row) => pick(row, select));
    }),
    deleteMany: vi.fn(async ({ where }: { where: Where }) => {
      guard('deleteMany');
      const gone = rows.filter((row) => matches(row, where));
      for (const row of gone) rows.splice(rows.indexOf(row), 1);
      return { count: gone.length };
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Where; data: Row }) => {
      guard('updateMany');
      const hit = rows.filter((row) => matches(row, where));
      for (const row of hit) Object.assign(row, data);
      return { count: hit.length };
    }),
    create: vi.fn(async ({ data }: { data: Row }) => {
      guard('create');
      const row = { id: randomUUID(), ...data };
      rows.push(row);
      return { ...row };
    }),
  };
}
type Table = ReturnType<typeof table>;

// $transaction(fn): like the database, a throw undoes every change made inside it.
function database<T extends Record<string, Table>>(tables: T) {
  const db = {
    ...tables,
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const saved: Row[][] = Object.values(tables).map((t) => t.rows.map((row) => ({ ...row })));
      try {
        return await fn(db);
      } catch (error) {
        Object.values(tables).forEach((t, i) => t.rows.splice(0, t.rows.length, ...(saved[i] ?? [])));
        throw error;
      }
    }),
  };
  return db;
}

export const identityDb = database({ user: table('user'), auditLog: table('auditLog') });
export const catalogDb = database({ asset: table('asset') });
export const communityDb = database({
  review: table('review'), collection: table('collection'), collectionAsset: table('collectionAsset'), report: table('report'),
});

export const storage = { remove: vi.fn(async (_key: string) => undefined) };

export function resetAll(): void {
  vi.clearAllMocks();
  for (const db of [identityDb, catalogDb, communityDb]) {
    for (const [key, value] of Object.entries(db)) if (key !== '$transaction') (value as Table).rows.length = 0;
  }
}

export function seedUser(role: 'USER' | 'ADMIN', status: 'ACTIVE' | 'SUSPENDED'): string {
  const id = randomUUID();
  identityDb.user.rows.push({
    id, username: `us8-${id.slice(0, 8)}`, email: `${id.slice(0, 8)}@us8.example.test`, role, status,
    confirmedViolations: status === 'SUSPENDED' ? 5 : 0, suspendedAt: status === 'SUSPENDED' ? new Date() : null,
    createdAt: new Date(),
  });
  return id;
}

export function seedAsset(ownerId: string, previewKey: string | null = null): string {
  const id = randomUUID();
  catalogDb.asset.rows.push({ id, ownerId, fileKey: `assets/${id}`, previewKey });
  return id;
}

export function seedReview(authorId: string, assetId: string): string {
  const id = randomUUID();
  communityDb.review.rows.push({ id, authorId, assetId, rating: 3 });
  return id;
}

export function seedCollection(ownerId: string, assetIds: string[]): string {
  const id = randomUUID();
  communityDb.collection.rows.push({ id, ownerId });
  for (const assetId of assetIds) communityDb.collectionAsset.rows.push({ collectionId: id, assetId });
  return id;
}

export function seedReport(authorId: string, assetId: string, status: 'open' | 'resolved' | 'rejected'): string {
  const id = randomUUID();
  communityDb.report.rows.push({ id, authorId, assetId, assetName: 'US-8 asset', status });
  return id;
}

// The real schema deletes collection_asset rows with their collection (onDelete: Cascade); the double does the same.
const deleteCollections = communityDb.collection.deleteMany.getMockImplementation()!;
communityDb.collection.deleteMany.mockImplementation(async (args) => {
  const ids = communityDb.collection.rows.filter((row) => matches(row, args.where)).map((row) => row.id);
  const result = await deleteCollections(args);
  await communityDb.collectionAsset.deleteMany({ where: { collectionId: { in: ids } } });
  return result;
});

export const ids = (rows: Row[]) => rows.map((row) => row.id);
