import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient as IdentityClient } from '../../../identity/src/generated/prisma/client';
import { PrismaClient as CatalogClient } from '../../../catalog/src/generated/prisma/client';
import { PrismaClient as CommunityClient } from '../../src/generated/prisma/client';
import { PrismaClient as MailerClient } from '../../../mailer/src/generated/prisma/client';
import { testEnv as authEnv } from '../../../identity/test/helpers/fixtures';

export const testEnv = {
  ...authEnv, identityUrl: '', catalogUrl: '', communityUrl: '', mailerUrl: '',
  mailerApiKey: randomUUID(), apiKey: '', smtpUrl: '',
  mailFrom: 'Asset Store <support@example.test>', siteUrl: 'https://site.example.test', pollMs: 1_000_000,
};
testEnv.apiKey = testEnv.mailerApiKey;

// Never load an application's .env. Local database access requires explicit opt-in.
export const databaseUrl = process.env.US7_TEST_DATABASE_URL
  ?? (process.env.CI === 'true' ? process.env.DATABASE_URL : undefined);
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || !(url.pathname.startsWith('/us7_test') || (process.env.CI === 'true' && url.pathname === '/ci'))
    || url.search || url.hash) {
    throw new Error('US-7 requires a loopback PostgreSQL database named us7_test* (or ci in CI), without URL parameters.');
  }
}
const connectionString = databaseUrl ?? 'postgresql://unused@127.0.0.1:1/us7_test_unused';
const prefix = `us7_${randomUUID().replaceAll('-', '')}`;
export const schemas = {
  identity: `${prefix}_identity`, catalog: `${prefix}_catalog`, community: `${prefix}_community`, mailer: `${prefix}_mailer`,
};
const adapter = (schema: string) => new PrismaPg({ connectionString }, { schema });
export const identityDb = new IdentityClient({ adapter: adapter(schemas.identity) });
export const catalogDb = new CatalogClient({ adapter: adapter(schemas.catalog) });
export const communityDb = new CommunityClient({ adapter: adapter(schemas.community) });
export const mailerDb = new MailerClient({ adapter: adapter(schemas.mailer) });
const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
const created: string[] = [];

export async function provision(): Promise<void> {
  const client = await pool.connect();
  try {
    for (const service of ['identity', 'catalog', 'community', 'mailer'] as const) {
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

export async function clean(): Promise<void> {
  for (const [service, tables] of Object.entries({
    identity: ['user_account', 'audit_log'], catalog: ['asset', 'tag', 'audit_log'],
    community: ['report', 'review', 'collection', 'audit_log'], mailer: ['event'],
  })) {
    const schema = schemas[service as keyof typeof schemas];
    await pool.query(`TRUNCATE ${tables.map((table) => `"${schema}"."${table}"`).join(', ')} CASCADE`);
  }
}

export async function dispose(): Promise<void> {
  try {
    await Promise.all([identityDb.$disconnect(), catalogDb.$disconnect(), communityDb.$disconnect(), mailerDb.$disconnect()]);
    for (const schema of created) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
  } finally { await pool.end(); }
}

export async function failAuditWrites(): Promise<() => Promise<void>> {
  const schema = schemas.community;
  await pool.query(`CREATE FUNCTION "${schema}".us7_fail() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'US-7 controlled audit failure'; END; $$`);
  await pool.query(`CREATE TRIGGER us7_fail BEFORE INSERT ON "${schema}".audit_log
    FOR EACH ROW EXECUTE FUNCTION "${schema}".us7_fail()`);
  return async () => {
    await pool.query(`DROP TRIGGER us7_fail ON "${schema}".audit_log`);
    await pool.query(`DROP FUNCTION "${schema}".us7_fail()`);
  };
}

// Full persistent state unaffected by a rejection, including sensitive boundary fields such as session revocation.
export async function contentSnapshot() {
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
  };
}

export async function snapshot() {
  return {
    content: await contentSnapshot(),
    reports: await communityDb.report.findMany({ orderBy: { id: 'asc' } }),
    audit: await communityDb.auditLog.findMany({ orderBy: { id: 'asc' } }),
    events: await mailerDb.event.findMany({ orderBy: { id: 'asc' } }),
    emails: await mailerDb.email.findMany({ orderBy: { id: 'asc' } }),
  };
}

export async function seedFixture() {
  // The mailer intentionally suppresses example.test and other reserved domains. These synthetic addresses
  // match the existing mailer test convention and are used only with an injected in-memory delivery transport.
  const user = (username: string, role: 'USER' | 'ADMIN' = 'USER', confirmedViolations = 0) => identityDb.user.create({ data: {
    username, email: `${username}@us7-mail-fixture.cz`, role, passwordHash: 'test-only-unused-hash', confirmedViolations,
    violations: { create: Array.from({ length: confirmedViolations }, () => ({ reportId: randomUUID() })) },
    sessions: { create: { refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } },
  } });
  const admin = await user('us7-admin', 'ADMIN');
  const owner = await user('us7-owner', 'USER', 4);
  const author = await user('us7-report-author');
  const unrelated = await user('us7-unrelated');
  const asset = await catalogDb.asset.create({ data: {
    ownerId: owner.id, name: 'US-7 <tree> & leaves', description: 'A valid published tree model', type: '3d',
    fileKey: `assets/${randomUUID()}`, previewKey: `previews/${randomUUID()}`, previewContentType: 'image/png',
    fileName: 'tree.obj', fileSize: 128, contentType: 'application/octet-stream', downloadCount: 7,
    tags: { create: ['nature', 'us7-tree'].map((name) => ({ tag: { create: { name } } })) },
  } });
  await communityDb.review.createMany({ data: [
    { assetId: asset.id, authorId: author.id, rating: 5, comment: 'Useful tree' },
    { assetId: asset.id, authorId: unrelated.id, rating: 3, comment: 'Good model' },
  ] });
  await communityDb.collection.create({ data: {
    ownerId: unrelated.id, name: 'Trees', assets: { create: { assetId: asset.id } },
  } });
  for (const { reportId } of await identityDb.violation.findMany({ where: { userId: owner.id } })) {
    await communityDb.report.create({ data: {
      id: reportId, assetId: null, assetName: 'Previous deleted asset', assetOwnerId: owner.id, authorId: unrelated.id,
      reason: 'copyright', status: 'resolved', decidedById: admin.id, decidedAt: new Date(),
    } });
  }
  const report = await communityDb.report.create({ data: {
    assetId: asset.id, assetName: asset.name, assetOwnerId: owner.id, authorId: author.id, reason: 'copyright',
  } });
  return { admin, owner, author, unrelated, asset, report };
}
