import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { vi } from 'vitest';
import { PrismaClient as IdentityClient } from '../../../identity/src/generated/prisma/client';
import { PrismaClient as CatalogClient } from '../../src/generated/prisma/client';
import { PrismaClient as CommunityClient } from '../../../community/src/generated/prisma/client';
import { testEnv as authEnv } from '../../../identity/test/helpers/fixtures';

export const testEnv = {
  ...authEnv, identityUrl: '', catalogUrl: '', communityUrl: '',
  mailerUrl: '', mailerApiKey: '', maxUploadMb: 1,
};

// CI's service job already has a disposable PostgreSQL database. Never consume a local application's .env.
export const databaseUrl = process.env.SPRINT12_TEST_DATABASE_URL
  ?? (process.env.CI === 'true' ? process.env.DATABASE_URL : undefined);
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || !(url.pathname.startsWith('/regression_test') || (process.env.CI === 'true' && url.pathname === '/ci'))
    || url.search || url.hash) {
    throw new Error('Regression tests require loopback PostgreSQL named regression_test* (or ci in CI), without URL parameters.');
  }
}
const connectionString = databaseUrl ?? 'postgresql://unused@127.0.0.1:1/regression_test_unused';
const prefix = `reg_${randomUUID().replaceAll('-', '')}`;
export const schemas = { identity: `${prefix}_identity`, catalog: `${prefix}_catalog`, community: `${prefix}_community` };
const adapter = (schema: string) => new PrismaPg({ connectionString }, { schema });
export const identityDb = new IdentityClient({ adapter: adapter(schemas.identity) });
export const catalogDb = new CatalogClient({ adapter: adapter(schemas.catalog) });
export const communityDb = new CommunityClient({ adapter: adapter(schemas.community) });
const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
const created: string[] = [];
const tables = {
  identity: ['user_account', 'session', 'user_violation', 'audit_log'],
  catalog: ['asset', 'asset_tag', 'tag', 'audit_log'],
  community: ['report', 'review', 'collection', 'collection_asset', 'audit_log'],
};

export async function provision() {
  const client = await pool.connect();
  try {
    for (const service of ['identity', 'catalog', 'community'] as const) {
      await client.query(`CREATE SCHEMA "${schemas[service]}"`);
      created.push(schemas[service]);
      await client.query(`SET search_path TO "${schemas[service]}"`);
      const directory = resolve(__dirname, `../../../${service}/prisma/migrations`);
      const migrations = (await readdir(directory, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
      for (const migration of migrations) {
        await client.query(await readFile(resolve(directory, migration, 'migration.sql'), 'utf8'));
      }
    }
  } finally { client.release(); }
}

export async function clean() {
  for (const service of ['community', 'catalog', 'identity'] as const) {
    await pool.query(`TRUNCATE ${tables[service].map((table) => `"${schemas[service]}"."${table}"`).join(', ')} CASCADE`);
  }
  objects.clear();
  storage.upload.mockReset().mockImplementation(upload);
  storage.download.mockReset().mockImplementation(download);
  storage.remove.mockReset().mockImplementation(remove);
}

export async function dispose() {
  try {
    await Promise.all([identityDb.$disconnect(), catalogDb.$disconnect(), communityDb.$disconnect()]);
    for (const schema of created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
  } finally { await pool.end(); }
}

// Snapshots are read from PostgreSQL, including columns not explicitly mentioned by an individual test.
export async function snapshot() {
  const database: Record<string, unknown> = {};
  for (const service of ['identity', 'catalog', 'community'] as const) {
    for (const table of tables[service]) {
      const result = await pool.query(`SELECT to_jsonb(t) AS row FROM "${schemas[service]}"."${table}" t ORDER BY to_jsonb(t)::text`);
      database[`${service}.${table}`] = result.rows.map((row) => row.row as unknown);
    }
  }
  return { database, objects: [...objects].sort(([a], [b]) => a.localeCompare(b))
    .map(([key, object]) => ({ key, contentType: object.contentType, bytes: object.bytes.toString('base64') })) };
}

// Only fixed table/action choices and random schema identifiers enter SQL; no HTTP input is interpolated.
export async function failWrite(service: 'catalog' | 'community', target: 'assetCreated' | 'assetUpdated' | 'assetDeleted' | 'collection' | 'collection_asset') {
  const schema = schemas[service];
  const deleting = target === 'collection' || target === 'collection_asset';
  const table = deleting ? target : 'audit_log';
  const operation = deleting ? 'DELETE' : 'INSERT';
  const condition = deleting ? '' : `WHEN (NEW.action = '${target}')`;
  await pool.query(`CREATE FUNCTION "${schema}".reg_fail() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Controlled regression database failure'; END; $$`);
  await pool.query(`CREATE TRIGGER reg_fail BEFORE ${operation} ON "${schema}"."${table}"
    FOR EACH ROW ${condition} EXECUTE FUNCTION "${schema}".reg_fail()`);
  return async () => {
    await pool.query(`DROP TRIGGER reg_fail ON "${schema}"."${table}"`);
    await pool.query(`DROP FUNCTION "${schema}".reg_fail()`);
  };
}

export const assetBytes = Buffer.from('o RegressionTree\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
export const previewBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
export const objects = new Map<string, { bytes: Buffer; contentType: string }>();

// External S3 boundary only: multipart parsing, validation, models and transactions still run for real.
function upload(key: string, body: Readable, contentType: string) {
  let aborted = false;
  const done = (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk));
    if (aborted) throw new Error('Test upload aborted');
    objects.set(key, { bytes: Buffer.concat(chunks), contentType });
  })();
  return { done: () => done, abort: async () => { aborted = true; } };
}
async function download(key: string, range?: { start: number; end: number }) {
  const object = objects.get(key);
  if (!object) throw Object.assign(new Error('Missing test object'), { name: 'NoSuchKey' });
  return Readable.from([range ? object.bytes.subarray(range.start, range.end + 1) : object.bytes]);
}
async function remove(key: string) { objects.delete(key); }
export const storage = { upload: vi.fn(upload), download: vi.fn(download), remove: vi.fn(remove) };
