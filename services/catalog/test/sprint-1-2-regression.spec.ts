import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from './helpers/http';
import {
  assetBytes, previewBytes, catalogDb, communityDb, identityDb, storage, objects, testEnv,
  databaseUrl, provision, clean, dispose, snapshot, failWrite,
} from './helpers/regression-data';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/regression-data.js')).testEnv }));
vi.mock('../../identity/src/config/env', async () => ({ env: (await import('./helpers/regression-data.js')).testEnv }));
vi.mock('../../community/src/config/env', async () => ({ env: (await import('./helpers/regression-data.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/regression-data.js')).catalogDb }));
vi.mock('../../identity/src/db/prisma', async () => ({ prisma: (await import('./helpers/regression-data.js')).identityDb }));
vi.mock('../../community/src/db/prisma', async () => ({ prisma: (await import('./helpers/regression-data.js')).communityDb }));
vi.mock('../src/storage/file-storage', async () => ({ FileStorage: (await import('./helpers/regression-data.js')).storage }));

import { AssetModel } from '../src/models/asset.model';

type Account = { id: string; username: string; email: string; cookie: string };
type Asset = { id: string; ownerId: string; name: string; description: string; type: string;
  tagList: string[]; ownerName: string; averageRating: number | null; reviewCount: number; downloadCount: number; previewUrl: string };
type Page<T> = { itemList: T[]; pageInfo: { total: number; pageIndex: number; pageSize: number } };
type Report = { id: string; status: string; authorId: string; assetOwnerId: string };
const incrementDownloads = AssetModel.incrementDownloads;

describe.skipIf(!databaseUrl)('Sprint 1–2 PostgreSQL regression (SPRINT12_TEST_DATABASE_URL or CI database)', () => {
  const servers: Awaited<ReturnType<typeof serve>>[] = [];
  const password = `Regression-${randomUUID()}`;
  let owner: Account;
  let author: Account;
  let other: Account;
  let admin: Account;

  beforeAll(async () => {
    await provision();
    const apps = await Promise.all([
      import('../../identity/src/app.js'), import('../src/app.js'), import('../../community/src/app.js'),
    ]);
    for (const { app } of apps) servers.push(await serve(app));
    testEnv.identityUrl = servers[0]!.url;
    testEnv.catalogUrl = servers[1]!.url;
    testEnv.communityUrl = servers[2]!.url;
  });
  afterAll(async () => {
    try { await Promise.all(servers.map(({ server }) => close(server))); }
    finally { await dispose(); }
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    await clean();
    owner = await register('reg-owner');
    author = await register('reg-author');
    other = await register('reg-other');
    admin = await register('reg-admin', 'ADMIN');
    for (const name of ['nature', 'low-poly']) {
      expect((await jsonRequest(testEnv.catalogUrl, '/api/tags', owner, { name })).status).toBe(201);
    }
  });
  afterEach(clean);

  function jsonRequest(base: string, path: string, account: Account | null, data?: unknown, method = 'POST') {
    return request(base, path, { method, headers: {
      ...(account ? { Cookie: account.cookie } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
    }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  }
  async function json<T>(response: Response, status: number): Promise<T> {
    expect(response.status).toBe(status);
    return await response.json() as T;
  }
  function get(base: string, path: string, account?: Account) {
    return request(base, path, { headers: account ? { Cookie: account.cookie } : {} });
  }
  async function register(username: string, role: 'USER' | 'ADMIN' = 'USER'): Promise<Account> {
    const email = `${username}@example.test`;
    const created = await json<{ id: string }>(await jsonRequest(testEnv.identityUrl, '/api/auth/register', null,
      { username, email, password }), 201);
    if (role === 'ADMIN') await identityDb.user.update({ where: { id: created.id }, data: { role } });
    const response = await jsonRequest(testEnv.identityUrl, '/api/auth/login', null, { email, password });
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    expect(cookie).toContain('access_token=');
    expect(cookie).toContain('refresh_token=');
    return { id: created.id, username, email, cookie };
  }
  function form(name = 'Regression Tree', tags = ['nature', 'low-poly']) {
    const data = new FormData();
    data.set('name', name);
    data.set('description', 'A published regression asset');
    data.set('type', '3d');
    for (const tag of tags) data.append('tagList', tag);
    data.set('file', new Blob([new Uint8Array(assetBytes)], { type: 'application/octet-stream' }), 'tree.obj');
    data.set('preview', new Blob([new Uint8Array(previewBytes)], { type: 'image/png' }), 'tree.png');
    return data;
  }
  function upload(data: FormData, account = owner, path = '/api/assets', method = 'POST') {
    return request(testEnv.catalogUrl, path, { method, headers: { Cookie: account.cookie }, body: data });
  }
  async function publish(name = 'Regression Tree', account = owner, tags = ['nature', 'low-poly']) {
    return json<Asset>(await upload(form(name, tags), account), 201);
  }
  async function readAsset(id: string) {
    return json<Asset>(await get(testEnv.catalogUrl, `/api/assets/${id}`), 200);
  }
  async function list(query = '', account?: Account) {
    return json<Page<Asset>>(await get(testEnv.catalogUrl, `/api/assets${query}`, account), 200);
  }
  function removeAsset(id: string, account = owner) {
    return jsonRequest(testEnv.catalogUrl, `/api/assets/${id}`, account, undefined, 'DELETE');
  }
  async function review(asset: Asset, account: Account, rating: number) {
    return json<{ id: string; averageRating: number; reviewCount: number }>(await jsonRequest(testEnv.communityUrl,
      `/api/assets/${asset.id}/reviews`, account, { rating, comment: `Review by ${account.username}` }), 201);
  }
  async function report(asset: Asset, account = author) {
    return json<Report>(await jsonRequest(testEnv.communityUrl, `/api/assets/${asset.id}/reports`, account, { reason: 'copyright' }), 201);
  }
  function decide(id: string, decision: 'accept' | 'deny', account = admin) {
    return jsonRequest(testEnv.communityUrl, `/api/reports/${id}/${decision}`, account);
  }
  async function collection(account: Account, assetIds: string[]) {
    const created = await json<{ id: string; ownerId: string }>(await jsonRequest(testEnv.communityUrl,
      '/api/collections', account, { name: `${account.username} collection` }), 201);
    expect(created.ownerId).toBe(account.id);
    expect(await communityDb.collectionAsset.count({ where: { collectionId: created.id } })).toBe(0);
    for (const assetId of assetIds) {
      expect((await jsonRequest(testEnv.communityUrl, `/api/collections/${created.id}/assets`, account, { assetId })).status).toBe(201);
    }
    return created;
  }
  async function history(account: Account, count: number) {
    for (let i = 0; i < count; i++) {
      const historical = await communityDb.report.create({ data: {
        assetId: null, assetName: `Historical asset ${i}`, assetOwnerId: account.id, authorId: author.id,
        reason: 'spam', status: 'resolved', decidedById: admin.id, decidedAt: new Date(),
      } });
      const response = await request(testEnv.identityUrl, `/internal/users/${account.id}/violations`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Internal-Key': testEnv.internalKey },
        body: JSON.stringify({ reportId: historical.id }),
      });
      expect(response.status).toBe(200);
    }
  }
  async function download(asset: Asset, account?: Account) {
    // Await the real post-stream counter write directly, without sleeps or racing the response's finish event.
    let completed!: () => void;
    let failed!: (error: unknown) => void;
    const counted = new Promise<void>((resolve, reject) => { completed = resolve; failed = reject; });
    vi.spyOn(AssetModel, 'incrementDownloads').mockImplementationOnce(async (id) => {
      try { await incrementDownloads(id); completed(); }
      catch (error) { failed(error); throw error; }
    });
    const response = await get(testEnv.catalogUrl, `/api/assets/${asset.id}/download`, account);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(assetBytes);
    await counted;
  }
  async function expectAudit(action: string, objectId: string, actorId: string) {
    expect(await catalogDb.auditLog.findMany({ where: { action, objectId } }))
      .toEqual([expect.objectContaining({ action, objectType: 'asset', objectId, actorId })]);
  }

  it('REG-S1-01: registration hashes passwords, rejects duplicates, and logout revokes refresh rather than promising immediate access-JWT revocation', async () => {
    const stored = await identityDb.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(stored.passwordHash).not.toBe(password);
    expect(await argon2.verify(stored.passwordHash, password)).toBe(true);
    const before = await snapshot();
    const duplicate = await jsonRequest(testEnv.identityUrl, '/api/auth/register', null,
      { username: 'different-name', email: owner.email.toUpperCase(), password });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: 'This email already exists' });
    const wrongPassword = await jsonRequest(testEnv.identityUrl, '/api/auth/login', null, { email: owner.email, password: `${password}-wrong` });
    expect(wrongPassword.status).toBe(401);
    expect(await snapshot()).toEqual(before);
    const me = await json<{ user: { id: string; role: string } }>(await get(testEnv.identityUrl, '/api/auth/me', owner), 200);
    expect(me.user).toMatchObject({ id: owner.id, role: 'USER' });
    const logout = await jsonRequest(testEnv.identityUrl, '/api/auth/logout', owner);
    expect(logout.status).toBe(200);
    expect(logout.headers.getSetCookie()).toEqual(expect.arrayContaining([
      expect.stringMatching(/^access_token=;/), expect.stringMatching(/^refresh_token=;/),
    ]));
    expect((await identityDb.session.findMany({ where: { userId: owner.id } })).every((session) => session.revokedAt !== null)).toBe(true);
    expect((await jsonRequest(testEnv.identityUrl, '/api/auth/refresh', owner)).status).toBe(401);
    expect((await get(testEnv.identityUrl, '/api/auth/me', owner)).status).toBe(200);
  });

  it.each([
    { username: '', email: 'new@example.test', password: 'valid-test-password' },
    { username: 'new-name', email: 'invalid-address', password: 'valid-test-password' },
    { username: 'new-name', email: 'new@example.test', password: 'short' },
  ])('REG-S1-01: invalid registration %j persists neither account nor session', async (data) => {
    const before = await snapshot();
    expect((await jsonRequest(testEnv.identityUrl, '/api/auth/register', null, data)).status).toBe(400);
    expect(await snapshot()).toEqual(before);
  });

  it('REG-INT-01: authenticated asset lifecycle persists file, preview, normalized tags, catalogue/My assets and audit identifiers', async () => {
    expect((await list()).itemList).toEqual([]);
    const tag = await json<{ id: string; name: string }>(await jsonRequest(testEnv.catalogUrl, '/api/tags', owner, { name: ' NEW-TAG ' }), 201);
    expect(tag.name).toBe('new-tag');
    expect((await jsonRequest(testEnv.catalogUrl, '/api/tags', owner, { name: 'New-Tag' })).status).toBe(409);
    expect(await catalogDb.tag.count({ where: { name: 'new-tag' } })).toBe(1);
    const asset = await publish('Lifecycle Tree', owner, ['nature', 'NEW-TAG', 'nature']);
    const stored = await catalogDb.asset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(stored).toMatchObject({ ownerId: owner.id, name: asset.name, fileName: 'tree.obj', fileSize: assetBytes.length, previewContentType: 'image/png' });
    expect(objects.get(stored.fileKey)?.bytes).toEqual(assetBytes);
    expect(objects.get(stored.previewKey!)?.bytes).toEqual(previewBytes);
    expect(await catalogDb.assetTag.count({ where: { assetId: asset.id } })).toBe(2);
    const visible = await readAsset(asset.id);
    expect(visible).toMatchObject({ id: asset.id, ownerName: owner.username, type: '3d', tagList: ['nature', 'new-tag'], averageRating: null, downloadCount: 0 });
    expect(visible.previewUrl).toContain(asset.id);
    expect((await list('', author)).itemList.map(({ id }) => id)).toEqual([asset.id]);
    expect((await list(`?ownerId=${owner.id}`)).itemList.map(({ id }) => id)).toEqual([asset.id]);
    const edited = await json<Asset>(await jsonRequest(testEnv.catalogUrl, `/api/assets/${asset.id}`, owner,
      { name: 'Edited Tree', description: 'Updated description', tagList: ['low-poly'] }, 'PUT'), 200);
    expect(edited).toMatchObject({ id: asset.id, ownerId: owner.id, name: 'Edited Tree', description: 'Updated description', tagList: ['low-poly'] });
    await expectAudit('assetCreated', asset.id, owner.id);
    await expectAudit('assetUpdated', asset.id, owner.id);
    expect((await removeAsset(asset.id)).status).toBe(204);
    expect(await catalogDb.asset.findUnique({ where: { id: asset.id } })).toBeNull();
    expect(await catalogDb.assetTag.count({ where: { assetId: asset.id } })).toBe(0);
    expect(objects.size).toBe(0);
    expect((await list()).itemList).toEqual([]);
    expect((await list(`?ownerId=${owner.id}`)).itemList).toEqual([]);
    expect((await get(testEnv.catalogUrl, `/api/assets/${asset.id}`)).status).toBe(404);
    await expectAudit('assetDeleted', asset.id, owner.id);
    const after = await snapshot();
    expect((await removeAsset(asset.id)).status).toBe(404);
    expect(await snapshot()).toEqual(after);
  });

  it('REG-S1-06/07: catalogue SQL search, literal wildcards, AND tags, stable pagination and owner filtering', async () => {
    const both = await publish('Tree 100% oak');
    const one = await publish('Tree birch', author, ['nature']);
    const neither = await publish('Rock', other, []);
    expect((await list('?name=tReE')).itemList.map(({ id }) => id).sort()).toEqual([both.id, one.id].sort());
    expect((await list('?name=100%25')).itemList.map(({ id }) => id)).toEqual([both.id]);
    expect((await list('?tagList=nature&tagList=low-poly')).itemList.map(({ id }) => id)).toEqual([both.id]);
    expect((await list('?tagList=missing')).itemList).toEqual([]);
    expect((await list(`?ownerId=${author.id}`)).itemList.map(({ id }) => id)).toEqual([one.id]);
    const pages = await Promise.all([0, 1, 2].map((page) => list(`?pageIndex=${page}&pageSize=1`)));
    expect(pages.every((page) => page.pageInfo.total === 3 && page.itemList.length === 1)).toBe(true);
    expect(pages.flatMap((page) => page.itemList.map(({ id }) => id)).sort()).toEqual([both.id, one.id, neither.id].sort());
    expect((await list('?pageIndex=3&pageSize=1')).itemList).toEqual([]);
    const before = await snapshot();
    expect((await get(testEnv.catalogUrl, '/api/assets?pageSize=0')).status).toBe(400);
    expect(await snapshot()).toEqual(before);
  });

  it('REG-INT-02: reviews and guest/registered downloads retain exact SQL state when the owner edits metadata and replaces the preview', async () => {
    const asset = await publish();
    await review(asset, author, 3);
    expect(await review(asset, other, 5)).toMatchObject({ averageRating: 4, reviewCount: 2 });
    const third = await register('reg-third-reviewer');
    expect(await review(asset, third, 5)).toMatchObject({ averageRating: 4.3, reviewCount: 3 });
    const reviews = await communityDb.review.findMany({ orderBy: { id: 'asc' } });
    await download(asset);
    expect((await readAsset(asset.id)).downloadCount).toBe(1);
    await download(asset, author);
    const before = await catalogDb.asset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(before.downloadCount).toBe(2);
    const update = new FormData();
    update.set('name', 'Updated Tree');
    update.set('description', 'New description');
    update.set('tagList', 'low-poly');
    update.set('preview', new Blob([new Uint8Array(previewBytes)], { type: 'image/png' }), 'replacement.png');
    const edited = await json<Asset>(await upload(update, owner, `/api/assets/${asset.id}`, 'PUT'), 200);
    expect(edited).toMatchObject({ id: asset.id, ownerId: owner.id, name: 'Updated Tree', description: 'New description', tagList: ['low-poly'], averageRating: 4.3, reviewCount: 3, downloadCount: 2 });
    const after = await catalogDb.asset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(after).toMatchObject({ id: before.id, ownerId: before.ownerId, type: before.type, fileKey: before.fileKey,
      fileName: before.fileName, fileSize: before.fileSize, downloadCount: 2 });
    expect(after.previewKey).not.toBe(before.previewKey);
    expect(objects.has(before.previewKey!)).toBe(false);
    expect(objects.get(after.previewKey!)?.bytes).toEqual(previewBytes);
    expect(objects.get(after.fileKey)?.bytes).toEqual(assetBytes);
    expect(await communityDb.review.findMany({ orderBy: { id: 'asc' } })).toEqual(reviews);
    await expectAudit('assetUpdated', asset.id, owner.id);
  });

  it('REG-S1-04/05: a non-owner cannot edit or delete another account’s asset and a guest cannot publish', async () => {
    const asset = await publish();
    const before = await snapshot();
    expect((await jsonRequest(testEnv.catalogUrl, `/api/assets/${asset.id}`, author, { name: 'Stolen' }, 'PUT')).status).toBe(403);
    expect((await removeAsset(asset.id, author)).status).toBe(403);
    expect((await jsonRequest(testEnv.catalogUrl, '/api/assets', null, {})).status).toBe(401);
    expect(await snapshot()).toEqual(before);
  });

  it('REG-INT-03: deleting an asset removes dependents in both databases but preserves collections, shared tags and resolved moderation history', async () => {
    const asset = await publish();
    const unrelated = await publish('Other Tree', other);
    await review(asset, author, 3);
    await review(asset, other, 5);
    await review(unrelated, author, 4);
    const first = await collection(author, [asset.id, unrelated.id]);
    const second = await collection(other, [asset.id]);
    const resolved = await report(asset);
    expect((await decide(resolved.id, 'accept')).status).toBe(200);
    const rejected = await report(asset, other);
    expect((await decide(rejected.id, 'deny')).status).toBe(200);
    const open = await report(asset);
    const historyBefore = await communityDb.report.findUniqueOrThrow({ where: { id: resolved.id } });
    const collectionsBefore = await communityDb.collection.findMany({ orderBy: { id: 'asc' } });
    const usersBefore = await identityDb.user.findMany({ orderBy: { id: 'asc' } });
    const tagsBefore = await catalogDb.tag.findMany({ orderBy: { id: 'asc' } });
    const unrelatedBefore = await catalogDb.asset.findUniqueOrThrow({ where: { id: unrelated.id } });
    const beforeUnauthorizedLink = await snapshot();
    expect((await jsonRequest(testEnv.communityUrl, `/api/collections/${first.id}/assets`, other, { assetId: unrelated.id })).status).toBe(403);
    expect(await snapshot()).toEqual(beforeUnauthorizedLink);

    expect((await removeAsset(asset.id)).status).toBe(204);

    expect(await catalogDb.asset.findUnique({ where: { id: asset.id } })).toBeNull();
    expect(await catalogDb.asset.findUnique({ where: { id: unrelated.id } })).toEqual(unrelatedBefore);
    expect(await catalogDb.assetTag.count({ where: { assetId: asset.id } })).toBe(0);
    expect(await catalogDb.tag.findMany({ orderBy: { id: 'asc' } })).toEqual(tagsBefore);
    expect(await catalogDb.assetTag.count({ where: { assetId: unrelated.id } })).toBe(2);
    expect(await communityDb.review.findMany()).toEqual([expect.objectContaining({ assetId: unrelated.id, authorId: author.id, rating: 4 })]);
    expect(await communityDb.collection.findMany({ orderBy: { id: 'asc' } })).toEqual(collectionsBefore);
    expect(await communityDb.collectionAsset.findMany()).toEqual([expect.objectContaining({ collectionId: first.id, assetId: unrelated.id })]);
    expect(await communityDb.collectionAsset.count({ where: { collectionId: second.id } })).toBe(0);
    expect(await communityDb.report.findUnique({ where: { id: resolved.id } })).toEqual({ ...historyBefore, assetId: null });
    expect(await communityDb.report.count({ where: { id: { in: [open.id, rejected.id] } } })).toBe(0);
    expect(await identityDb.user.findMany({ orderBy: { id: 'asc' } })).toEqual(usersBefore);
    expect(objects.size).toBe(2);
    await expectAudit('assetDeleted', asset.id, owner.id);
  });

  it.each(['assetCreated', 'assetUpdated', 'assetDeleted'] as const)(
    'REG-INT-05: failure to write %s rolls back the database operation and cleans only newly uploaded objects', async (action) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const asset = action === 'assetCreated' ? null : await publish();
      if (action === 'assetDeleted') {
        await review(asset!, author, 3);
        await collection(author, [asset!.id]);
      }
      const before = await snapshot();
      const restore = await failWrite('catalog', action);
      try {
        const response = action === 'assetCreated' ? await upload(form())
          : action === 'assetDeleted' ? await removeAsset(asset!.id)
            : await jsonRequest(testEnv.catalogUrl, `/api/assets/${asset!.id}`, owner,
              { name: 'Must roll back', tagList: ['low-poly'] }, 'PUT');
        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({ error: 'Writing to the audit log failed.' });
        expect(await snapshot()).toEqual(before);
      } finally { await restore(); }
    },
  );

  it('REG-S1-05: a storage deletion error is logged while the authorized database deletion succeeds', async () => {
    const asset = await publish();
    const stored = await catalogDb.asset.findUniqueOrThrow({ where: { id: asset.id } });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    storage.remove.mockRejectedValueOnce(new Error('Controlled storage failure'));

    expect((await removeAsset(asset.id)).status).toBe(204);

    expect(await catalogDb.asset.findUnique({ where: { id: asset.id } })).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringContaining(stored.fileKey), expect.any(Error));
    expect(objects.has(stored.fileKey)).toBe(true);
    expect(objects.has(stored.previewKey!)).toBe(false);
    await expectAudit('assetDeleted', asset.id, owner.id);
  });

  it('REG-S1-05/INT-06: failed community cleanup must not leave reviews or collection links pointing to a missing asset', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const asset = await publish();
    await review(asset, author, 3);
    await collection(author, [asset.id]);
    const before = await snapshot();
    const restore = await failWrite('community', 'collection_asset');
    try {
      const response = await removeAsset(asset.id);

      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: 'Deleting the reviews, collection items and reports of the asset failed' });
      expect(await snapshot()).toEqual(before);
      const retainedAssets = new Set((await catalogDb.asset.findMany({ select: { id: true } })).map(({ id }) => id));
      const orphanedReviews = (await communityDb.review.findMany()).filter((row) => !retainedAssets.has(row.assetId));
      const orphanedLinks = (await communityDb.collectionAsset.findMany()).filter((row) => !retainedAssets.has(row.assetId));
      // This checks referential integrity without requiring a particular distributed rollback implementation.
      expect.soft(orphanedReviews).toEqual([]);
      expect(orphanedLinks).toEqual([]);
    } finally { await restore(); }
    expect((await removeAsset(asset.id)).status).toBe(204);
    expect(await catalogDb.asset.count({ where: { id: asset.id } })).toBe(0);
    expect(await communityDb.review.count({ where: { assetId: asset.id } })).toBe(0);
    expect(await communityDb.collectionAsset.count({ where: { assetId: asset.id } })).toBe(0);
    expect(objects.size).toBe(0);
  });

  it.each(['missing object', 'storage unavailable'] as const)('REG-S1-06: %s never increments the download counter', async (kind) => {
    const asset = await publish();
    const error = Object.assign(new Error(kind), { name: kind === 'missing object' ? 'NoSuchKey' : 'StorageUnavailable' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const before = await snapshot();
    storage.download.mockRejectedValueOnce(error);

    const response = await get(testEnv.catalogUrl, `/api/assets/${asset.id}/download`);

    expect(response.status).toBe(kind === 'missing object' ? 404 : 502);
    expect(await snapshot()).toEqual(before);
    expect((await readAsset(asset.id)).downloadCount).toBe(0);
  });

  it.each(['missing name', 'missing type', 'missing file', 'invalid file', 'oversized file',
    'missing preview', 'invalid preview', 'oversized preview', 'unknown tag'] as const)(
    'REG-S1-02: publishing with %s leaves no asset, tag links, audit entry or uploaded object', async (invalid) => {
      const data = form();
      if (invalid === 'missing name') data.delete('name');
      if (invalid === 'missing type') data.delete('type');
      if (invalid === 'missing file') data.delete('file');
      if (invalid === 'missing preview') data.delete('preview');
      if (invalid === 'invalid file') data.set('file', new Blob(['executable']), 'test.exe');
      if (invalid === 'invalid preview') data.set('preview', new Blob(['not an image']), 'preview.svg');
      if (invalid === 'oversized file') data.set('file', new Blob([new Uint8Array(1024 * 1024 + 1)]), 'large.obj');
      if (invalid === 'oversized preview') data.set('preview', new Blob([new Uint8Array(2 * 1024 * 1024 + 1)]), 'large.png');
      if (invalid === 'unknown tag') data.set('tagList', 'nonexistent-tag');
      const before = await snapshot();

      const response = await upload(data);

      expect(response.status).toBe(invalid.startsWith('oversized') ? 413 : 400);
      expect(await response.json()).toHaveProperty('error', expect.any(String));
      expect(await snapshot()).toEqual(before);
    },
  );

  it('REG-S1-02: a genuinely suspended owner cannot publish using a previously issued access cookie', async () => {
    await history(owner, 5);
    const before = await snapshot();
    const response = await upload(form());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'A suspended account cannot publish assets' });
    expect(await snapshot()).toEqual(before);
  });

  it('REG-INT-04/05: rejection at four violations preserves the account and asset; acceptance reaches five without implicitly deleting either', async () => {
    const asset = await publish();
    await history(owner, 4);
    const beforeOwner = await identityDb.user.findUniqueOrThrow({ where: { id: owner.id } });
    const beforeAsset = await catalogDb.asset.findUniqueOrThrow({ where: { id: asset.id } });
    const complaint = await report(asset);
    expect(await communityDb.report.findUnique({ where: { id: complaint.id } })).toMatchObject({
      assetId: asset.id, authorId: author.id, reason: 'copyright', status: 'open', createdAt: expect.any(Date),
    });
    const deniedBefore = await snapshot();
    expect((await decide(complaint.id, 'deny', author)).status).toBe(403);
    expect(await snapshot()).toEqual(deniedBefore);
    expect((await decide(complaint.id, 'deny')).status).toBe(200);
    expect(await identityDb.user.findUnique({ where: { id: owner.id } })).toEqual(beforeOwner);
    expect(await catalogDb.asset.findUnique({ where: { id: asset.id } })).toEqual(beforeAsset);
    const openPage = await json<Page<Report>>(await get(testEnv.communityUrl, '/api/reports?status=open', admin), 200);
    expect(openPage.itemList).toEqual([]);
    const rejectedPage = await json<Page<Report>>(await get(testEnv.communityUrl, '/api/reports?status=rejected', admin), 200);
    expect(rejectedPage.itemList.map(({ id }) => id)).toEqual([complaint.id]);
    expect((await get(testEnv.communityUrl, `/api/reports/${complaint.id}`, admin)).status).toBe(200);
    const next = await report(asset, other);

    const accepted = await json<Report>(await decide(next.id, 'accept'), 200);

    expect(accepted.status).toBe('resolved');
    expect(await identityDb.user.findUnique({ where: { id: owner.id } })).toMatchObject({
      status: 'SUSPENDED', confirmedViolations: 5, suspendedAt: expect.any(Date),
    });
    expect(await identityDb.violation.count({ where: { userId: owner.id } })).toBe(5);
    const sessions = await identityDb.session.findMany({ where: { userId: owner.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.revokedAt).not.toBeNull();
    expect(await catalogDb.asset.findUnique({ where: { id: asset.id } })).toEqual(beforeAsset);
    expect(await communityDb.auditLog.findMany({ where: { objectId: { in: [complaint.id, next.id] } }, orderBy: { action: 'asc' } }))
      .toEqual([
        expect.objectContaining({ action: 'reportRejected', actorId: admin.id, objectId: complaint.id }),
        expect.objectContaining({ action: 'reportResolved', actorId: admin.id, objectId: next.id }),
      ]);
    const after = await snapshot();
    expect((await decide(next.id, 'accept')).status).toBe(409);
    expect((await decide(complaint.id, 'deny')).status).toBe(409);
    expect(await snapshot()).toEqual(after);
    expect((await jsonRequest(testEnv.identityUrl, '/api/auth/login', null, { email: owner.email, password })).status).toBe(403);
    expect((await jsonRequest(testEnv.identityUrl, '/api/auth/refresh', owner)).status).toBe(401);
  });

  it('REG-S2-05/INT-06: eligible user deletion cascades in PostgreSQL, retains history and unrelated content, and makes account retrieval/login impossible', async () => {
    const asset = await publish();
    const unrelated = await publish('Surviving Tree', other);
    await review(asset, author, 3);
    await review(unrelated, owner, 5);
    const ownCollection = await collection(owner, [unrelated.id]);
    const survivingCollection = await collection(author, [asset.id, unrelated.id]);
    const decidedByOwner = await report(unrelated, owner);
    expect((await decide(decidedByOwner.id, 'deny')).status).toBe(200);
    const retainedReport = await communityDb.report.findUniqueOrThrow({ where: { id: decidedByOwner.id } });
    const ownOpen = await report(unrelated, owner);
    await history(owner, 5);
    const historyBefore = await communityDb.report.findMany({ where: { status: 'resolved' }, orderBy: { id: 'asc' } });
    const otherBefore = await identityDb.user.findUniqueOrThrow({ where: { id: other.id } });
    const unrelatedBefore = await catalogDb.asset.findUniqueOrThrow({ where: { id: unrelated.id } });
    const catalogAuditBefore = await catalogDb.auditLog.findMany({ orderBy: { id: 'asc' } });
    const communityAuditBefore = await communityDb.auditLog.findMany({ orderBy: { id: 'asc' } });
    const listBefore = await json<Page<{ id: string; confirmedViolations: number }>>(
      await get(testEnv.identityUrl, '/api/users?status=suspended', admin), 200);
    expect(listBefore.itemList).toEqual([expect.objectContaining({ id: owner.id, confirmedViolations: 5 })]);
    const historyView = await json<Page<Report>>(await get(testEnv.communityUrl, `/api/reports?status=resolved&assetOwnerId=${owner.id}`, admin), 200);
    expect(historyView.itemList).toHaveLength(5);
    const beforeUnauthorized = await snapshot();
    expect((await jsonRequest(testEnv.identityUrl, `/api/users/${owner.id}`, author, undefined, 'DELETE')).status).toBe(403);
    expect((await jsonRequest(testEnv.identityUrl, `/api/users/${owner.id}`, null, undefined, 'DELETE')).status).toBe(401);
    expect(await snapshot()).toEqual(beforeUnauthorized);

    const response = await jsonRequest(testEnv.identityUrl, `/api/users/${owner.id}`, admin, undefined, 'DELETE');

    expect(response.status).toBe(204);
    expect(await identityDb.user.findUnique({ where: { id: owner.id } })).toBeNull();
    expect(await identityDb.session.count({ where: { userId: owner.id } })).toBe(0);
    expect(await identityDb.violation.count({ where: { userId: owner.id } })).toBe(0);
    expect(await catalogDb.asset.findUnique({ where: { id: asset.id } })).toBeNull();
    expect(await communityDb.review.count()).toBe(0);
    expect(await communityDb.collection.findUnique({ where: { id: ownCollection.id } })).toBeNull();
    expect(await communityDb.collectionAsset.findMany()).toEqual([expect.objectContaining({ collectionId: survivingCollection.id, assetId: unrelated.id })]);
    expect(await communityDb.report.findUnique({ where: { id: ownOpen.id } })).toBeNull();
    expect(await communityDb.report.findUnique({ where: { id: decidedByOwner.id } })).toEqual(retainedReport);
    expect(await communityDb.report.findMany({ where: { status: 'resolved' }, orderBy: { id: 'asc' } })).toEqual(historyBefore);
    expect(await identityDb.user.findUnique({ where: { id: other.id } })).toEqual(otherBefore);
    expect(await catalogDb.asset.findUnique({ where: { id: unrelated.id } })).toEqual(unrelatedBefore);
    expect(await catalogDb.assetTag.count({ where: { assetId: unrelated.id } })).toBe(2);
    expect(await catalogDb.assetTag.count()).toBe(2);
    expect(await catalogDb.tag.count()).toBe(2);
    expect(await catalogDb.auditLog.findMany({ orderBy: { id: 'asc' } })).toEqual(catalogAuditBefore);
    expect(await communityDb.auditLog.findMany({ orderBy: { id: 'asc' } })).toEqual(communityAuditBefore);
    expect(objects.size).toBe(2);
    expect(await identityDb.auditLog.findMany({ where: { objectId: owner.id } })).toEqual([
      expect.objectContaining({ action: 'userDeleted', objectType: 'user', actorId: admin.id }),
    ]);
    expect((await get(testEnv.identityUrl, `/api/users/${owner.id}`, admin)).status).toBe(404);
    expect((await get(testEnv.identityUrl, '/api/auth/me', owner)).status).toBe(401);
    expect((await jsonRequest(testEnv.identityUrl, '/api/auth/login', null, { email: owner.email, password })).status).toBe(401);
    const listAfter = await json<Page<unknown>>(await get(testEnv.identityUrl, '/api/users?status=suspended', admin), 200);
    expect(listAfter.itemList).toEqual([]);
  });

  it.each(['another admin', 'self'] as const)('REG-S2-05: a suspended administrator (%s) cannot be deleted and no cascade runs', async (kind) => {
    const target = kind === 'self' ? admin : other;
    await publish('Admin-owned asset', target);
    await identityDb.user.update({ where: { id: target.id }, data: { role: 'ADMIN' } });
    await history(target, 5);
    const before = await snapshot();
    const response = await jsonRequest(testEnv.identityUrl, `/api/users/${target.id}`, admin, undefined, 'DELETE');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'An admin account cannot be deleted.' });
    expect(await snapshot()).toEqual(before);
  });

  it('REG-S2-05: a suspended account with only four confirmed violations is ineligible for permanent deletion', async () => {
    await publish();
    await history(owner, 4);
    await identityDb.user.update({ where: { id: owner.id }, data: { status: 'SUSPENDED', suspendedAt: new Date() } });
    const before = await snapshot();

    const response = await jsonRequest(testEnv.identityUrl, `/api/users/${owner.id}`, admin, undefined, 'DELETE');

    // Five violations are an explicit US-8 prerequisite; 409 follows the existing precondition convention.
    expect.soft(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Only an account with at least 5 confirmed violations can be deleted.' });
    expect(await snapshot()).toEqual(before);
  });

  it('REG-S2-05: community transaction failure preserves the suspended account and every dependent row', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await publish();
    const unrelated = await publish('Other asset', other);
    await review(unrelated, owner, 5);
    await collection(owner, [unrelated.id]);
    await history(owner, 5);
    const before = await snapshot();
    const restore = await failWrite('community', 'collection');
    try {
      const response = await jsonRequest(testEnv.identityUrl, `/api/users/${owner.id}`, admin, undefined, 'DELETE');
      expect(response.status).toBe(502);
      expect(await snapshot()).toEqual(before);
    } finally { await restore(); }
  });
});
