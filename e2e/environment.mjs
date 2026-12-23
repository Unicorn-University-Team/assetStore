import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import pg from 'pg';
import argon2 from 'argon2';
import S3rver from 's3rver';
import { S3Client, CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);
mkdirSync('.e2e', { recursive: true });
const compose = ['compose', '-f', 'e2e/compose.yml'];
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
}
if (process.argv[2] === 'down') {
  // Only volumes owned by this dedicated Compose project are removed.
  run('docker', [...compose, 'down', '--volumes']);
  process.exit(0);
}
if (process.argv[2] !== 'serve') throw new Error('Use serve or down');
run('docker', [...compose, 'up', '-d', '--wait', '--wait-timeout', '90']);
const db = (name) => `postgresql://acceptance:local-acceptance-only@127.0.0.1:15439/${name}`;
const client = new pg.Client({ connectionString: db('acceptance') });
await client.connect();
// Hard-coded dedicated names; no production URL or existing .env can enter reset commands.
for (const name of ['acceptance_identity', 'acceptance_catalog', 'acceptance_community']) {
  await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${name}`);
}
await client.end();

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
// Deliberate allowlist: don't inherit AWS profiles, remote service URLs or mail credentials.
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR || '/tmp',
  NODE_ENV: 'test',
  JWT_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
  JWT_PUBLIC_KEY: Buffer.from(publicKey).toString('base64'),
  INTERNAL_KEY: randomUUID(),
  IDENTITY_URL: 'http://127.0.0.1:15171',
  CATALOG_URL: 'http://127.0.0.1:15172',
  COMMUNITY_URL: 'http://127.0.0.1:15173',
  MAILER_URL: '', MAILER_API_KEY: '',
  S3_BUCKET: 'acceptance-us5-us8', AWS_REGION: 'us-east-1',
  AWS_ACCESS_KEY_ID: 'S3RVER', AWS_SECRET_ACCESS_KEY: 'S3RVER',
  AWS_ENDPOINT_URL_S3: 'http://127.0.0.1:19009',
  AWS_EC2_METADATA_DISABLED: 'true',
};
mkdirSync('.e2e/storage', { recursive: true });
const storage = new S3rver({ address: '127.0.0.1', port: 19009, directory: path.join(root, '.e2e/storage'), silent: true });
await storage.run();
const s3 = new S3Client({
  endpoint: env.AWS_ENDPOINT_URL_S3, forcePathStyle: true, region: env.AWS_REGION,
  credentials: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY },
});
const deadline = Date.now() + 60_000;
while (true) {
  try {
    try { await s3.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET })); }
    catch { await s3.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET })); }
    break;
  } catch (error) {
    if (Date.now() > deadline) throw error;
    await delay(250); // readiness polling, never a business-test sleep
  }
}
for (const service of ['identity', 'catalog', 'community']) {
  run(process.execPath, ['../../node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: path.join(root, 'services', service),
    env: { ...env, DATABASE_URL: db(`acceptance_${service}`) },
  });
}
const admin = { id: randomUUID(), username: 'acceptance_admin', email: 'admin@acceptance.invalid', password: randomUUID() };
const identity = new pg.Client({ connectionString: db('acceptance_identity') });
await identity.connect();
await identity.query(`INSERT INTO user_account (id, username, email, password_hash, role, updated_at)
  VALUES ($1,$2,$3,$4,'ADMIN',now())`, [admin.id, admin.username, admin.email, await argon2.hash(admin.password)]);
await identity.end();
writeFileSync('.e2e/runtime.json', JSON.stringify({ admin, startedAt: new Date().toISOString() }), { mode: 0o600 });

const children = [];
function start(name, args, cwd, extra = {}) {
  const log = createWriteStream(`.e2e/${name}.log`, { flags: 'w' });
  const child = spawn(process.execPath, args, { cwd, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log); child.stderr.pipe(log);
  children.push(child);
  child.on('exit', (code) => { if (code && !stopping) { console.error(`${name} exited with ${code}; see .e2e/${name}.log`); stop(1); } });
}
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  void storage.close();
  process.exitCode = code;
}
process.on('SIGTERM', () => stop());
process.on('SIGINT', () => stop());
for (const [service, port] of [['identity', 15171], ['catalog', 15172], ['community', 15173]]) {
  start(service, ['--import', 'tsx', 'src/server.ts'], path.join(root, 'services', service), {
    PORT: String(port), DATABASE_URL: db(`acceptance_${service}`),
  });
}
for (const url of [env.IDENTITY_URL, env.CATALOG_URL, env.COMMUNITY_URL]) {
  const until = Date.now() + 45_000;
  while (true) {
    try { if ((await fetch(`${url}/health`)).ok) break; } catch {}
    if (Date.now() > until) { stop(1); throw new Error(`Not healthy: ${url}; see .e2e/*.log`); }
    await delay(200);
  }
}
start('frontend', ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '15179', '--strictPort'], path.join(root, 'frontend'));
console.log('Isolated acceptance stack ready on http://127.0.0.1:15179 (emails disabled).');
