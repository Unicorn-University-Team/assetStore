import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient as IdentityClient } from '../../src/generated/prisma/client';
import { PrismaClient as CatalogClient } from '../../../catalog/src/generated/prisma/client';
import { PrismaClient as CommunityClient } from '../../../community/src/generated/prisma/client';

// CI already provisions a disposable local database. Local runs must opt in explicitly.
export const databaseUrl = process.env.US8_TEST_DATABASE_URL
  ?? (process.env.CI === 'true' ? process.env.DATABASE_URL : undefined);
if (databaseUrl) {
  const url = new URL(databaseUrl);
  const database = url.pathname.slice(1);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || !(database.startsWith('us8_test') || (process.env.CI === 'true' && database === 'ci'))
    || url.search || url.hash) {
    throw new Error('US-8 requires a loopback test database named us8_test* (or ci in CI), without URL parameters.');
  }
}

const prefix = `us8_${randomUUID().replaceAll('-', '')}`;
export const schemas = { identity: `${prefix}_identity`, catalog: `${prefix}_catalog`, community: `${prefix}_community` };
const connectionString = databaseUrl ?? 'postgresql://unused@127.0.0.1:1/us8_test_unused';
const adapter = (schema: string) => new PrismaPg({ connectionString }, { schema });
export const identityDb = new IdentityClient({ adapter: adapter(schemas.identity) });
export const catalogDb = new CatalogClient({ adapter: adapter(schemas.catalog) });
export const communityDb = new CommunityClient({ adapter: adapter(schemas.community) });
const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });

export async function provision(): Promise<void> {
  const client = await pool.connect();
  try {
    for (const service of ['identity', 'catalog', 'community'] as const) {
      await client.query(`CREATE SCHEMA "${schemas[service]}"`);
      await client.query(`SET search_path TO "${schemas[service]}"`);
      const directory = resolve(__dirname, `../../../${service}/prisma/migrations`);
      const migrations = (await readdir(directory, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
      for (const migration of migrations) {
        await client.query(await readFile(resolve(directory, migration, 'migration.sql'), 'utf8'));
      }
    }
  } finally {
    client.release();
  }
}

export async function clean(): Promise<void> {
  // Only tables in this run's randomly named schemas can be touched.
  for (const [service, tables] of Object.entries({
    identity: 'user_account, audit_log', catalog: 'asset, tag, audit_log',
    community: 'review, collection, report, audit_log',
  })) {
    const schema = schemas[service as keyof typeof schemas];
    await pool.query(`TRUNCATE ${tables.split(', ').map((table) => `"${schema}"."${table}"`).join(', ')} CASCADE`);
  }
}

export async function dispose(): Promise<void> {
  await Promise.all([identityDb.$disconnect(), catalogDb.$disconnect(), communityDb.$disconnect()]);
  try {
    for (const schema of Object.values(schemas)) await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await pool.end();
  }
}

// A database error inside the real transaction, after earlier statements may have changed rows.
export async function failDeletes(service: 'catalog' | 'community', table: 'asset' | 'collection'): Promise<() => Promise<void>> {
  const schema = schemas[service];
  await pool.query(`CREATE FUNCTION "${schema}".us8_fail() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'US-8 controlled deletion failure'; END; $$`);
  await pool.query(`CREATE TRIGGER us8_fail BEFORE DELETE ON "${schema}"."${table}"
    FOR EACH ROW EXECUTE FUNCTION "${schema}".us8_fail()`);
  return async () => {
    await pool.query(`DROP TRIGGER us8_fail ON "${schema}"."${table}"`);
    await pool.query(`DROP FUNCTION "${schema}".us8_fail()`);
  };
}

export async function snapshot() {
  return {
    users: await identityDb.user.findMany({ orderBy: { id: 'asc' } }),
    sessions: await identityDb.session.findMany({ orderBy: { id: 'asc' } }),
    violations: await identityDb.violation.findMany({ orderBy: { reportId: 'asc' } }),
    identityAudit: await identityDb.auditLog.findMany({ orderBy: { id: 'asc' } }),
    assets: await catalogDb.asset.findMany({ orderBy: { id: 'asc' } }),
    tags: await catalogDb.tag.findMany({ orderBy: { id: 'asc' } }),
    assetTags: await catalogDb.assetTag.findMany({ orderBy: [{ assetId: 'asc' }, { tagId: 'asc' }] }),
    catalogAudit: await catalogDb.auditLog.findMany({ orderBy: { id: 'asc' } }),
    reviews: await communityDb.review.findMany({ orderBy: { id: 'asc' } }),
    collections: await communityDb.collection.findMany({ orderBy: { id: 'asc' } }),
    links: await communityDb.collectionAsset.findMany({ orderBy: [{ collectionId: 'asc' }, { assetId: 'asc' }] }),
    reports: await communityDb.report.findMany({ orderBy: { id: 'asc' } }),
    communityAudit: await communityDb.auditLog.findMany({ orderBy: { id: 'asc' } }),
  };
}
