/**
 * Asset Store — real HTTP end-to-end acceptance test for US-1, US-1.1, US-2, US-3, US-4.
 * Node >= 20. No mocks. Requires a dedicated non-production deployment and three test accounts.
 * Run: node --test test/e2e/us-1-to-us-4.acceptance.test.mjs
 * WARNING: creates a tag and collection that have no public delete API; deletes the newly made asset.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

const mandatory = [
  'E2E_BASE_URL', 'E2E_OWNER_EMAIL', 'E2E_OWNER_PASSWORD',
  'E2E_REVIEWER_EMAIL', 'E2E_REVIEWER_PASSWORD',
  'E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD',
];

// Do not contact a deployment or modify any data unless an operator deliberately opts in.
if (process.env.E2E_ALLOW_DESTRUCTIVE !== '1') {
  throw new Error('Set E2E_ALLOW_DESTRUCTIVE=1 to acknowledge that this creates and deletes real test data.');
}
for (const key of mandatory) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}

const base = new URL(process.env.E2E_BASE_URL);
if (!['http:', 'https:'].includes(base.protocol)) throw new Error('E2E_BASE_URL must be http(s).');
if (base.username || base.password || base.search || base.hash || base.pathname !== '/') {
  throw new Error('E2E_BASE_URL must be an origin such as https://staging.example.org (no path, credentials or query).');
}
if (base.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) {
  throw new Error('Use HTTPS for non-local environments (login credentials must not be sent over plain HTTP).');
}
// Refuse to accidentally run on a likely production host without an explicit second opt-in.
if (process.env.E2E_ALLOW_PUBLIC_HOST !== '1' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) {
  throw new Error('Non-local host: set E2E_ALLOW_PUBLIC_HOST=1 only for a dedicated staging/test deployment.');
}

const runId = randomBytes(5).toString('hex');
const tagInput = `E2E-${runId.toUpperCase()}`;
const tag = tagInput.toLowerCase();
const originalName = `E2E asset ${runId}`;
const updatedName = `${originalName} updated`;
const modelBytes = Buffer.from('o E2EAsset\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const state = { assetId: null, collectionId: null, tag, runId };

async function api(path, { method = 'GET', cookie, json, form, headers = {} } = {}) {
  if (json !== undefined && form !== undefined) throw new Error('Use JSON or FormData, not both.');
  const response = await fetch(new URL(path, base), {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : form,
    signal: AbortSignal.timeout(20_000),
    redirect: 'manual',
  });
  return response;
}

async function jsonOf(response) {
  const raw = await response.text();
  if (!raw) return null;
  try { return JSON.parse(raw); }
  catch { throw new Error(`${response.status}: unexpected non-JSON response: ${raw.slice(0, 250)}`); }
}

async function expectHttp(response, status, label) {
  if (response.status !== status) {
    throw new Error(`${label}: expected HTTP ${status}, got ${response.status}: ${JSON.stringify(await jsonOf(response))}`);
  }
  return response;
}

async function login(email, password) {
  const response = await api('/api/auth/login', { method: 'POST', json: { email, password } });
  await expectHttp(response, 200, `login ${email}`);
  // Node 20+ Undici supports getSetCookie; keep only the short-lived access cookie.
  const setCookies = response.headers.getSetCookie();
  const accessCookie = setCookies.map((c) => c.split(';', 1)[0]).find((c) => c.startsWith('access_token='));
  assert.ok(accessCookie, 'Login must set access_token cookie');
  const meRes = await expectHttp(await api('/api/auth/me', { cookie: accessCookie }), 200, 'auth/me');
  const me = await jsonOf(meRes);
  assert.ok(me?.user?.id, 'auth/me must return the user ID');
  return { id: me.user.id, role: me.user.role, cookie: accessCookie };
}

function ids(list) { return list.map((item) => item.id); }

async function waitFor(check, label, timeoutMs = 4000) {
  const end = Date.now() + timeoutMs;
  let last;
  do {
    last = await check();
    if (last.ok) return last.value;
    await new Promise((resolve) => setTimeout(resolve, 120));
  } while (Date.now() < end);
  throw new Error(`${label}: condition was not observed; last result: ${JSON.stringify(last)}`);
}

async function audit(adminCookie, action, assetId, actorId) {
  const url = `/api/audit-log?${new URLSearchParams({ action, objectType: 'asset', objectId: assetId, limit: '100' })}`;
  const response = await expectHttp(await api(url, { cookie: adminCookie }), 200, `audit ${action}`);
  const body = await jsonOf(response);
  assert.ok(Array.isArray(body?.itemList), 'audit-log must have an itemList');
  assert.ok(body.itemList.some((row) => row.action === action && row.objectId === assetId
    && row.objectType === 'asset' && row.actorId === actorId),
  `Missing ${action} audit entry for asset ${assetId} and actor ${actorId}`);
}

function assetForm() {
  const form = new FormData();
  form.set('name', originalName);
  form.set('description', `Automated acceptance test ${runId}`);
  form.set('type', '3d');
  form.append('tagList', tag);
  form.set('file', new Blob([modelBytes], { type: 'text/plain' }), `e2e-${runId}.obj`);
  // Current AM asset/create requires a preview even though US-1 doesn't mention it.
  form.set('preview', new Blob([pngBytes], { type: 'image/png' }), `e2e-${runId}.png`);
  return form;
}

test('E2E US-1 → US-1.1 → US-2 → US-4 → US-3: real HTTP acceptance journey', { timeout: 120_000 }, async (t) => {
  // Using two USER accounts proves ownership boundaries. Admin is read-only for audit checks.
  const owner = await login(process.env.E2E_OWNER_EMAIL, process.env.E2E_OWNER_PASSWORD);
  const reviewer = await login(process.env.E2E_REVIEWER_EMAIL, process.env.E2E_REVIEWER_PASSWORD);
  const admin = await login(process.env.E2E_ADMIN_EMAIL, process.env.E2E_ADMIN_PASSWORD);
  assert.equal(owner.role, 'USER', 'Owner account must have USER role');
  assert.equal(reviewer.role, 'USER', 'Reviewer account must have USER role');
  assert.equal(admin.role, 'ADMIN', 'Audit reader must have ADMIN role');
  assert.notEqual(owner.id, reviewer.id, 'Reviewer must not own the asset');

  const step = async (name, run) => {
    if (!await t.test(name, run)) throw new Error(`Acceptance step failed: ${name}`);
  };

  try {
    await step('US-1.1: unknown tag is offered for creation and stored lowercase', async () => {
      const before = await jsonOf(await expectHttp(await api(`/api/tags?prefix=${encodeURIComponent(tag)}`), 200, 'find tag'));
      assert.equal(before.itemList.some((item) => item.name === tag), false, 'Fresh tag must not already exist');
      const created = await jsonOf(await expectHttp(await api('/api/tags', {
        method: 'POST', cookie: owner.cookie, json: { name: tagInput },
      }), 201, 'create tag'));
      assert.equal(created.name, tag);
      assert.ok(created.id);
      const after = await jsonOf(await expectHttp(await api(`/api/tags?prefix=${encodeURIComponent(tag)}`), 200, 'check tag'));
      assert.ok(after.itemList.some((item) => item.id === created.id && item.name === tag));
    });

    await step('US-1: publish real multipart asset and verify My assets, catalogue, file, audit', async () => {
      const response = await expectHttp(await api('/api/assets', {
        method: 'POST', cookie: owner.cookie, form: assetForm(),
      }), 201, 'publish asset');
      const created = await jsonOf(response);
      assert.ok(created.id, 'Created asset ID');
      state.assetId = created.id;
      assert.equal(created.ownerId, owner.id);
      assert.equal(created.name, originalName);
      assert.equal(created.type, '3d');
      assert.ok(created.tagList.includes(tag), 'New tag is attached');
      assert.equal(created.downloadCount, 0);
      assert.equal(created.reviewCount, 0);
      assert.equal(created.averageRating, null);

      const asset = await jsonOf(await expectHttp(await api(`/api/assets/${state.assetId}`), 200, 'asset detail'));
      assert.equal(asset.id, state.assetId);
      const list = await jsonOf(await expectHttp(await api(`/api/assets?name=${encodeURIComponent(originalName)}`), 200, 'catalogue search'));
      assert.ok(ids(list.itemList).includes(state.assetId), 'Asset appears in public catalogue');
      const myAssets = await jsonOf(await expectHttp(await api(`/api/assets?ownerId=${owner.id}`), 200, 'My assets'));
      assert.ok(ids(myAssets.itemList).includes(state.assetId), 'Asset appears in owner list');
      const preview = await expectHttp(await api(`/api/assets/${state.assetId}/preview`), 200, 'preview download');
      assert.equal(preview.headers.get('content-type')?.split(';')[0], 'image/png');
      assert.deepEqual(Buffer.from(await preview.arrayBuffer()), pngBytes);
      await audit(admin.cookie, 'assetCreated', state.assetId, owner.id);
    });

    await step('Baseline download: obtain file and establish download counter for US-2', async () => {
      const file = await expectHttp(await api(`/api/assets/${state.assetId}/download`), 200, 'asset download');
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), modelBytes);
      await waitFor(async () => {
        const asset = await jsonOf(await api(`/api/assets/${state.assetId}`));
        return { ok: asset.downloadCount === 1, value: asset.downloadCount };
      }, 'Download count must increase to one');
    });

    await step('US-4: other user posts a dated review; owner/duplicate blocked; average updates', async () => {
      const ownerAttempt = await api(`/api/assets/${state.assetId}/reviews`, {
        method: 'POST', cookie: owner.cookie, json: { rating: 5, comment: 'Own asset' },
      });
      await expectHttp(ownerAttempt, 403, 'owner must not review own asset');
      const invalid = await api(`/api/assets/${state.assetId}/reviews`, {
        method: 'POST', cookie: reviewer.cookie, json: { rating: 6, comment: 'Invalid rating' },
      });
      await expectHttp(invalid, 400, 'invalid rating must be rejected');
      const start = Date.now();
      const reviewed = await jsonOf(await expectHttp(await api(`/api/assets/${state.assetId}/reviews`, {
        method: 'POST', cookie: reviewer.cookie, json: { rating: 4, comment: 'Useful 3D asset' },
      }), 201, 'post review'));
      assert.equal(reviewed.authorId, reviewer.id);
      assert.equal(reviewed.rating, 4);
      assert.equal(reviewed.comment, 'Useful 3D asset');
      assert.equal(reviewed.averageRating, 4);
      assert.equal(reviewed.reviewCount, 1);
      assert.ok(new Date(reviewed.createdAt).getTime() >= start - 2000, 'Review has creation time');
      assert.ok(new Date(reviewed.createdAt).getTime() <= Date.now() + 2000);
      await expectHttp(await api(`/api/assets/${state.assetId}/reviews`, {
        method: 'POST', cookie: reviewer.cookie, json: { rating: 1, comment: 'Duplicate' },
      }), 409, 'duplicate review');
      const listing = await jsonOf(await expectHttp(await api(`/api/assets/${state.assetId}/reviews`), 200, 'public reviews'));
      assert.equal(listing.pageInfo.total, 1);
      assert.equal(listing.itemList[0].authorId, reviewer.id);
      const asset = await jsonOf(await expectHttp(await api(`/api/assets/${state.assetId}`), 200, 'rating on asset'));
      assert.equal(asset.averageRating, 4);
      assert.equal(asset.reviewCount, 1);
    });

    await step('US-2: owner edits metadata/tags; review and download counter survive; audit written', async () => {
      await expectHttp(await api(`/api/assets/${state.assetId}`, {
        method: 'PUT', cookie: reviewer.cookie, json: { name: 'Unauthorized edit' },
      }), 403, 'only owner can edit');
      const changed = await jsonOf(await expectHttp(await api(`/api/assets/${state.assetId}`, {
        method: 'PUT', cookie: owner.cookie,
        json: { name: updatedName, description: `Updated by acceptance test ${runId}`, tagList: [tag] },
      }), 200, 'edit asset'));
      assert.equal(changed.name, updatedName);
      assert.equal(changed.description, `Updated by acceptance test ${runId}`);
      assert.deepEqual(changed.tagList, [tag]);
      assert.equal(changed.downloadCount, 1, 'US-2 must keep download count');
      assert.equal(changed.reviewCount, 1, 'US-2 must keep reviews');
      assert.equal(changed.averageRating, 4);
      await audit(admin.cookie, 'assetUpdated', state.assetId, owner.id);
      const reviews = await jsonOf(await expectHttp(await api(`/api/assets/${state.assetId}/reviews`), 200, 'review after edit'));
      assert.equal(reviews.pageInfo.total, 1, 'review persisted through edit');
    });

    await step('US-3 setup: asset is linked in a separate user collection', async () => {
      const collection = await jsonOf(await expectHttp(await api('/api/collections', {
        method: 'POST', cookie: reviewer.cookie,
        json: { name: `E2E collection ${runId}`, description: 'Disposable acceptance test collection' },
      }), 201, 'create collection'));
      state.collectionId = collection.id;
      assert.ok(state.collectionId);
      await expectHttp(await api(`/api/collections/${state.collectionId}/assets`, {
        method: 'POST', cookie: reviewer.cookie, json: { assetId: state.assetId },
      }), 201, 'add asset to collection');
      const detail = await jsonOf(await expectHttp(await api(`/api/collections/${state.collectionId}`, {
        cookie: reviewer.cookie,
      }), 200, 'collection detail'));
      assert.ok(ids(detail.assetList).includes(state.assetId), 'Asset in collection before deletion');
    });

    await step('US-3: owner deletes asset; file, reviews and collection links disappear; audit remains', async () => {
      await expectHttp(await api(`/api/assets/${state.assetId}`, {
        method: 'DELETE', cookie: reviewer.cookie,
      }), 403, 'non-owner cannot delete');
      await expectHttp(await api(`/api/assets/${state.assetId}`, {
        method: 'DELETE', cookie: owner.cookie,
      }), 204, 'owner deletes asset');
      await expectHttp(await api(`/api/assets/${state.assetId}`), 404, 'deleted asset detail');
      await expectHttp(await api(`/api/assets/${state.assetId}/download`), 404, 'deleted asset download');
      await expectHttp(await api(`/api/assets/${state.assetId}/preview`), 404, 'deleted asset preview');
      const myAssets = await jsonOf(await expectHttp(await api(`/api/assets?ownerId=${owner.id}`), 200, 'My assets after delete'));
      assert.ok(!ids(myAssets.itemList).includes(state.assetId), 'Asset absent from owner listing');
      const publicList = await jsonOf(await expectHttp(await api(`/api/assets?name=${encodeURIComponent(updatedName)}`), 200, 'catalogue after delete'));
      assert.ok(!ids(publicList.itemList).includes(state.assetId), 'Asset absent from catalogue');
      const reviews = await jsonOf(await expectHttp(await api(`/api/assets/${state.assetId}/reviews`), 200, 'review list after delete'));
      assert.equal(reviews.pageInfo.total, 0, 'All asset reviews deleted');
      const collection = await jsonOf(await expectHttp(await api(`/api/collections/${state.collectionId}`, {
        cookie: reviewer.cookie,
      }), 200, 'collection after delete'));
      assert.ok(!ids(collection.assetList).includes(state.assetId), 'Collection link removed');
      assert.equal(collection.pageInfo.total, 0, 'No hidden collection links remain');
      await audit(admin.cookie, 'assetDeleted', state.assetId, owner.id);
      state.assetId = null; // This asset was successfully cleaned up.
    });
  } finally {
    // Best-effort removal if any intermediate step failed. Never delete any pre-existing asset.
    if (state.assetId) {
      try {
        const response = await api(`/api/assets/${state.assetId}`, { method: 'DELETE', cookie: owner.cookie });
        t.diagnostic(`Cleanup: DELETE test asset ${state.assetId} → HTTP ${response.status}`);
      } catch (error) {
        t.diagnostic(`Cleanup failed for asset ${state.assetId}: ${String(error)}`);
      }
    }
    // There is no public delete API for tags or whole collections; they remain in the test system.
    t.diagnostic(`Persistent test fixtures (no public delete API): tag=${state.tag}; collection=${state.collectionId ?? 'none'}`);
  }
});
