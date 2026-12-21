import { test as base, expect, type Browser, type BrowserContext, type Page, type APIRequestContext, type APIResponse, type TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3';

export const baseURL = 'http://127.0.0.1:15179';
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
export const reasons = ['inappropriateContent', 'copyright', 'spam', 'brokenFile', 'other'];
export const labels = ['Inappropriate content', 'Copyright infringement', 'Spam or misleading', 'Broken or harmful file', 'Something else'];
export type Account = { id: string; username: string; email: string; password: string };
export type Asset = { id: string; name: string; ownerId: string };
export type Report = { id: string; assetId: string | null; assetOwnerId: string; authorId: string; reason: string; status: string; createdAt: string; decidedById: string | null; decidedAt: string | null };
type StoredAsset = Asset & { file_key: string; preview_key: string };
export async function json<T = any>(response: APIResponse, status = 200): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}

// Dedicated hard-coded URL; callers cannot inject a production connection string.
export async function sql(service: 'identity' | 'catalog' | 'community', query: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: `postgresql://acceptance:local-acceptance-only@127.0.0.1:15439/acceptance_${service}` });
  await client.connect();
  try { return (await client.query(query, values)).rows; }
  finally { await client.end(); }
}
const storage = new S3Client({ endpoint: 'http://127.0.0.1:19009', forcePathStyle: true, region: 'us-east-1', credentials: { accessKeyId: 'S3RVER', secretAccessKey: 'S3RVER' } });
export async function objectExists(key: string) {
  try { await storage.send(new HeadObjectCommand({ Bucket: 'acceptance-us5-us8', Key: key })); return true; }
  catch (error: any) { if (error.$metadata?.httpStatusCode === 404) return false; throw error; }
}

export class Scenario {
  contexts: BrowserContext[] = [];
  accounts: Account[] = [];
  sessions = new Map<string, BrowserContext>();
  logs: string[] = [];
  evidence: Record<string, unknown> = {};
  admin!: Account;
  owner!: Account;
  author!: Account;
  constructor(readonly browser: Browser, readonly info: TestInfo) {}
  async init() {
    this.admin = JSON.parse(readFileSync('.e2e/runtime.json', 'utf8')).admin;
    this.owner = await this.register('owner');
    this.author = await this.register('author');
  }
  async context(account?: Account) {
    if (account && this.sessions.has(account.id)) return this.sessions.get(account.id)!;
    const ctx = await this.browser.newContext({ baseURL });
    this.contexts.push(ctx);
    await ctx.tracing.start({ screenshots: true, snapshots: true, sources: true });
    // Keep diagnostics free of headers, cookies and login bodies.
    ctx.on('response', r => this.logs.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`));
    ctx.on('page', p => {
      p.on('pageerror', e => this.logs.push(`pageerror: ${e.message}`));
    });
    if (account) {
      if (this.info.title.startsWith('E2E-')) {
        const page = await ctx.newPage();
        await page.goto('/login');
        await page.getByLabel('E-mail').fill(account.email);
        await page.getByLabel('Password').fill(account.password);
        await page.locator('form').getByRole('button', { name: /Log in/ }).click();
        await expect(page).toHaveURL(baseURL + '/');
      } else {
        await json(await ctx.request.post('/api/auth/login', { data: { email: account.email, password: account.password } }));
      }
      this.sessions.set(account.id, ctx);
    }
    return ctx;
  }
  async api(account = this.admin): Promise<APIRequestContext> { return (await this.context(account)).request; }
  async page(account = this.admin) { const ctx = await this.context(account); return ctx.pages()[0] || ctx.newPage(); }
  async register(prefix: string): Promise<Account> {
    const suffix = randomUUID().slice(0, 12);
    const input = { username: `${prefix}_${suffix}`, email: `${prefix}_${suffix}@acceptance.invalid`, password: randomUUID() };
    const guest = await this.context();
    const user = await json(await guest.request.post('/api/auth/register', { data: input }), 201);
    const account = { ...input, id: user.id };
    this.accounts.push(account);
    return account;
  }
  async upload(owner = this.owner, ui = false): Promise<Asset> {
    const name = `Acceptance ${randomUUID()}`;
    if (ui) {
      const page = await this.page(owner);
      await page.goto('/my/assets/new');
      await page.getByLabel('Name', { exact: true }).fill(name);
      await page.getByLabel('Type', { exact: true }).selectOption('2d');
      await page.getByLabel('File', { exact: true }).setInputFiles({ name: 'asset.png', mimeType: 'image/png', buffer: png });
      await page.getByLabel('Preview', { exact: true }).setInputFiles({ name: 'preview.png', mimeType: 'image/png', buffer: png });
      const pending = page.waitForResponse(r => r.url().endsWith('/api/assets') && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      const response = await pending;
      expect(response.status(), await response.text()).toBe(201);
      const asset = await response.json();
      await expect(page).toHaveURL(`${baseURL}/assets/${asset.id}`);
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
      return asset;
    }
    return json(await (await this.api(owner)).post('/api/assets', { multipart: this.multipart(name) }), 201);
  }
  multipart(name = 'Suspended publication attempt') {
    return { name, type: '2d', file: { name: 'asset.png', mimeType: 'image/png', buffer: png }, preview: { name: 'preview.png', mimeType: 'image/png', buffer: png } };
  }
  async report(asset: Asset, author = this.author, reason = 'spam'): Promise<Report> {
    return json(await (await this.api(author)).post(`/api/assets/${asset.id}/reports`, { data: { reason } }), 201);
  }
  async uiReport(asset: Asset, author = this.author, label = labels[2]): Promise<Report> {
    const page = await this.page(author);
    await page.goto(`/assets/${asset.id}`);
    await page.getByRole('button', { name: 'Report this asset', exact: true }).click();
    await page.getByRole('radio', { name: new RegExp(label) }).check();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    const pending = page.waitForResponse(r => r.url().endsWith(`/assets/${asset.id}/reports`) && r.request().method() === 'POST');
    await page.getByRole('dialog').getByRole('button', { name: 'Send report', exact: true }).click();
    const response = await pending;
    expect(response.status(), await response.text()).toBe(201);
    await expect(page.getByRole('status')).toContainText('your report was sent');
    return response.json();
  }
  async decide(report: Report, action: 'accept' | 'deny', ui = false) {
    if (!ui) return json(await (await this.api()).post(`/api/reports/${report.id}/${action}`));
    const page = await this.page();
    await page.goto('/admin/reports');
    await page.getByRole('link', { name: (await json(await (await this.api()).get(`/api/reports/${report.id}`))).assetName, exact: true }).click();
    await expect(page).toHaveURL(`${baseURL}/admin/reports/${report.id}`);
    const label = action === 'accept' ? 'Accept report' : 'Deny report';
    await page.getByRole('button', { name: label, exact: true }).click();
    const pending = page.waitForResponse(r => r.url().endsWith(`/reports/${report.id}/${action}`) && r.request().method() === 'POST');
    await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click();
    const response = await pending;
    expect(response.status(), await response.text()).toBe(200);
    if (action === 'accept') await expect(page.getByRole('status')).toContainText('Report accepted.');
    else { await expect(page).toHaveURL(baseURL + '/admin/reports'); await expect(page.getByRole('status')).toContainText('Report denied.'); }
    return response.json();
  }
  async account(owner = this.owner) { return json(await (await this.api()).get(`/api/users/${owner.id}`)); }
  async storedReport(id: string) {
    const rows = await sql('community', 'SELECT * FROM report WHERE id=$1', [id]);
    this.evidence[`report:${id}`] = rows;
    return rows[0];
  }
  async audit(action: string, id: string, service: 'identity' | 'catalog' | 'community' = 'community') {
    const rows = await sql(service, 'SELECT * FROM audit_log WHERE action=$1 AND object_id=$2', [action, id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_id).toBe(this.admin.id);
    expect(rows[0].object_type).toBe(service === 'identity' ? 'user' : service === 'catalog' ? 'asset' : 'report');
    expect(new Date(rows[0].created_at).getTime()).toBeGreaterThan(Date.now() - 90_000);
    this.evidence[`audit:${id}`] = rows;
  }
  async suspend(ui = false, count = 5) {
    const assets: Asset[] = [], reports: Report[] = [];
    for (let i = 0; i < count; i++) {
      const asset = await this.upload(this.owner, ui);
      const report = ui ? await this.uiReport(asset, this.author, labels[i]) : await this.report(asset, this.author, reasons[i]);
      await this.decide(report, 'accept', ui);
      assets.push(asset); reports.push(report);
      const owner = await this.account();
      expect(owner.confirmedViolations).toBe(i + 1);
      expect(owner.status).toBe(i < 4 ? 'ACTIVE' : 'SUSPENDED');
      expect((await this.account(this.author)).confirmedViolations).toBe(0);
      const violations = await sql('identity', 'SELECT * FROM user_violation WHERE user_id=$1', [this.owner.id]);
      expect(violations).toHaveLength(i + 1);
      this.evidence[`violation-step:${i + 1}`] = { owner, violations };
    }
    return { assets, reports };
  }
  async content(asset: Asset) {
    const api = await this.api(this.author);
    await json(await api.post(`/api/assets/${asset.id}/reviews`, { data: { rating: 4, comment: 'Acceptance review' } }), 201);
    const collection = await json(await api.post('/api/collections', { data: { name: `Collection ${randomUUID()}` } }), 201);
    await json(await api.post(`/api/collections/${collection.id}/assets`, { data: { assetId: asset.id } }), 201);
    const rejected = await this.report(asset);
    await this.decide(rejected, 'deny');
    const open = await this.report(asset);
    const [stored] = await sql('catalog', 'SELECT * FROM asset WHERE id=$1', [asset.id]) as StoredAsset[];
    expect(await objectExists(stored.file_key)).toBe(true);
    expect(await objectExists(stored.preview_key)).toBe(true);
    this.evidence[`content-before:${asset.id}`] = { stored, collection, rejected, open };
    return { stored, collection, rejected, open };
  }
  async deleteAsset(asset: Asset, report: Report, ui = true) {
    if (!ui) { expect((await (await this.api()).delete(`/api/assets/${asset.id}`)).status()).toBe(204); return; }
    const page = await this.page();
    await page.goto(`/admin/reports/${report.id}`);
    await page.getByRole('button', { name: 'Delete asset', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete asset', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Asset deleted. The report stays as history.');
  }
  async assertDeletedAsset(asset: Asset, content: Awaited<ReturnType<Scenario['content']>>, resolved: Report) {
    const api = await this.api();
    expect((await api.get(`/api/assets/${asset.id}`)).status()).toBe(404);
    expect((await api.get(`/api/assets/${asset.id}/download`)).status()).toBe(404);
    expect((await api.get(`/api/assets/${asset.id}/preview`)).status()).toBe(404);
    expect((await json(await api.get(`/api/assets?name=${encodeURIComponent(asset.name)}`))).itemList).toEqual([]);
    expect(await sql('catalog', 'SELECT id FROM asset WHERE id=$1', [asset.id])).toEqual([]);
    for (const table of ['review', 'collection_asset']) expect(await sql('community', `SELECT * FROM ${table} WHERE asset_id=$1`, [asset.id])).toEqual([]);
    expect(await sql('community', 'SELECT * FROM collection WHERE id=$1', [content.collection.id])).toHaveLength(1);
    expect(await sql('community', 'SELECT * FROM report WHERE id=ANY($1::uuid[])', [[content.open.id, content.rejected.id]])).toEqual([]);
    const kept = await this.storedReport(resolved.id);
    expect(kept).toMatchObject({ status: 'resolved', asset_id: null, asset_name: asset.name, asset_owner_id: asset.ownerId, decided_by: this.admin.id });
    expect(await objectExists(content.stored.file_key)).toBe(false);
    expect(await objectExists(content.stored.preview_key)).toBe(false);
    await this.audit('reportResolved', resolved.id);
    this.evidence[`deleted-asset:${asset.id}`] = { removed: true, keptReport: kept, removedObjectKeys: [content.stored.file_key, content.stored.preview_key] };
  }
  async deleteAccount(ui = true, cancel = false) {
    if (!ui) { expect((await (await this.api()).delete(`/api/users/${this.owner.id}`)).status()).toBe(204); return; }
    const page = await this.page();
    await page.goto('/admin/users');
    await page.getByRole('link', { name: this.owner.username, exact: true }).click();
    await page.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Delete this account?' })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: cancel ? 'Cancel' : 'Delete account', exact: true }).click();
    if (cancel) await expect(page.getByRole('dialog')).toHaveCount(0);
    else { await expect(page).toHaveURL(baseURL + '/admin/users'); await expect(page.getByRole('status')).toHaveText(`${this.owner.username} was deleted.`); }
  }
  async ownContent() {
    const foreign = await this.upload(this.author);
    const api = await this.api(this.owner);
    await json(await api.post(`/api/assets/${foreign.id}/reviews`, { data: { rating: 3, comment: 'User-owned review' } }), 201);
    const collection = await json(await api.post('/api/collections', { data: { name: `Owned ${randomUUID()}` } }), 201);
    await json(await api.post(`/api/collections/${collection.id}/assets`, { data: { assetId: foreign.id } }), 201);
    const rejected = await this.report(foreign, this.owner);
    await this.decide(rejected, 'deny');
    const resolved = await this.report(foreign, this.owner);
    await this.decide(resolved, 'accept');
    const open = await this.report(foreign, this.owner);
    return { foreign, collection, rejected, resolved, open };
  }
  async assertOwnContentDeleted(content: Awaited<ReturnType<Scenario['ownContent']>>) {
    expect(await sql('community', 'SELECT * FROM review WHERE author_id=$1', [this.owner.id])).toEqual([]);
    expect(await sql('community', 'SELECT * FROM collection WHERE owner_id=$1', [this.owner.id])).toEqual([]);
    expect(await sql('community', 'SELECT * FROM collection_asset WHERE collection_id=$1', [content.collection.id])).toEqual([]);
    expect(await this.storedReport(content.open.id)).toBeUndefined();
    expect((await this.storedReport(content.resolved.id)).status).toBe('resolved');
    expect((await this.storedReport(content.rejected.id)).status).toBe('rejected');
    expect((await (await this.api()).get(`/api/assets/${content.foreign.id}`)).status()).toBe(200);
  }
  async assertDeletedAccount() {
    expect((await (await this.api()).get(`/api/users/${this.owner.id}`)).status()).toBe(404);
    for (const table of ['user_account', 'session', 'user_violation']) {
      const key = table === 'user_account' ? 'id' : 'user_id';
      expect(await sql('identity', `SELECT ${key} FROM ${table} WHERE ${key}=$1`, [this.owner.id])).toEqual([]);
    }
    const guest = await this.context();
    expect((await guest.request.post('/api/auth/login', { data: { email: this.owner.email, password: this.owner.password } })).status()).toBe(401);
    const users = await json(await (await this.api()).get('/api/users?status=suspended&pageSize=100'));
    expect(users.itemList.some((u: Account) => u.id === this.owner.id)).toBe(false);
    await this.audit('userDeleted', this.owner.id, 'identity');
    this.evidence['deleted-account'] = { id: this.owner.id, absent: true, loginStatus: 401 };
  }
  async finish() {
    try {
      for (const user of this.accounts) {
        const rows = await sql('identity', 'SELECT id, username, status, confirmed_violations, suspended_at FROM user_account WHERE id=$1', [user.id]);
        this.evidence[`account:${user.id}`] = rows;
      }
      await this.info.attach('persisted-state', { body: JSON.stringify(this.evidence, null, 2), contentType: 'application/json' });
      await this.info.attach('browser-http-log', { body: this.logs.join('\n'), contentType: 'text/plain' });
      if (this.info.status !== this.info.expectedStatus) {
        for (const [i, ctx] of this.contexts.entries()) {
          for (const [j, page] of ctx.pages().entries()) {
            await this.info.attach(`failure-${i}-${j}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
          }
          const trace = this.info.outputPath(`trace-${i}.zip`);
          await ctx.tracing.stop({ path: trace });
          await this.info.attach(`trace-${i}`, { path: trace, contentType: 'application/zip' });
        }
      } else for (const ctx of this.contexts) await ctx.tracing.stop();
    } finally { await Promise.all(this.contexts.map(c => c.close())); }
  }
}
export const test = base.extend<{ s: Scenario }>({
  s: async ({ browser }, use, info) => {
    const scenario = new Scenario(browser, info);
    try { await scenario.init(); await use(scenario); }
    finally { await scenario.finish(); }
  },
});
export { expect };
