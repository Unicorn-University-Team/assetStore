import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { importPKCS8, SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assetSummaries, catalogClient, communityPrisma, identityClient, privateKeyPem,
  reports, seedAsset, testEnv, userStatuses,
} from './helpers/us5-data';

// Exercise the actual Express route, authentication, controller and ReportModel.
// Replace only external dependencies; no production data is touched.
vi.mock('../src/config/env', async () => ({
  env: (await import('./helpers/us5-data.js')).testEnv,
}));
vi.mock('../src/db/prisma', async () => ({
  prisma: (await import('./helpers/us5-data.js')).communityPrisma,
}));
vi.mock('../src/clients/catalog.client', async () => ({
  CatalogClient: (await import('./helpers/us5-data.js')).catalogClient,
}));
vi.mock('../src/clients/identity.client', async () => ({
  IdentityClient: (await import('./helpers/us5-data.js')).identityClient,
}));

import { app } from '../src/app';

type ReportView = {
  id: string; assetId: string | null; assetName: string; assetOwnerId: string | null;
  authorId: string; reason: string; status: string; createdAt: string;
};

describe('US-5 — reject a second open report by the same user on the same asset', () => {
  let server: Server;
  let baseUrl: string;
  let key: Awaited<ReturnType<typeof importPKCS8>>;
  let assetId: string;
  let ownerId: string;
  let reporterA: string;
  let reporterB: string;
  let cookieA: string;
  let cookieB: string;
  let ownerCookie: string;
  let adminCookie: string;

  beforeAll(async () => {
    key = await importPKCS8(privateKeyPem, 'RS256');
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (!server) return;
    await new Promise<void>((resolve, reject) => {
      server.close((err) => err ? reject(err) : resolve());
      server.closeAllConnections();
    });
  });

  async function session(userId: string, role: 'USER' | 'ADMIN' = 'USER') {
    const token = await new SignJWT({ role })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(userId).setIssuedAt().setExpirationTime('5m').sign(key);
    return `access_token=${token}`;
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    reports.clear();
    assetSummaries.clear();
    userStatuses.clear();
    ownerId = randomUUID();
    reporterA = randomUUID();
    reporterB = randomUUID();
    assetId = seedAsset(ownerId).id;
    userStatuses.set(ownerId, 'ACTIVE');
    userStatuses.set(reporterA, 'ACTIVE');
    userStatuses.set(reporterB, 'ACTIVE');
    cookieA = await session(reporterA);
    cookieB = await session(reporterB);
    ownerCookie = await session(ownerId);
    adminCookie = await session(randomUUID(), 'ADMIN');
  });

  function create(cookie?: string, id = assetId, reason: unknown = 'inappropriateContent') {
    return fetch(`${baseUrl}/api/assets/${id}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ reason }), signal: AbortSignal.timeout(5_000),
    });
  }

  async function adminList(status = 'open') {
    const response = await fetch(`${baseUrl}/api/reports?status=${status}`, {
      headers: { Cookie: adminCookie }, signal: AbortSignal.timeout(5_000),
    });
    expect(response.status).toBe(200);
    return await response.json() as { itemList: ReportView[]; pageInfo: { total: number } };
  }

  it('TC-01: first report is created with open status, current date and author', async () => {
    const started = Date.now();
    const response = await create(cookieA);
    const finished = Date.now();
    expect(response.status).toBe(201);
    const body = await response.json() as ReportView;
    expect(body).toMatchObject({
      id: expect.any(String), assetId, assetName: 'US-5 example asset',
      assetOwnerId: ownerId, authorId: reporterA, reason: 'inappropriateContent', status: 'open',
    });
    expect(new Date(body.createdAt).getTime()).toBeGreaterThanOrEqual(started);
    expect(new Date(body.createdAt).getTime()).toBeLessThanOrEqual(finished);
    expect(reports.size).toBe(1);
    expect(communityPrisma.report.create).toHaveBeenCalledExactlyOnceWith({ data: {
      assetId, assetName: 'US-5 example asset', assetOwnerId: ownerId,
      authorId: reporterA, reason: 'inappropriateContent',
    } });
  });

  it('TC-02: a second OPEN report from the same user on the same asset returns 409', async () => {
    const first = await create(cookieA);
    expect(first.status).toBe(201);
    const original = await first.json() as ReportView;
    const second = await create(cookieA);
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: 'You have already reported this asset' });
    expect(reports.size).toBe(1);
    expect(reports.get(original.id)).toMatchObject({ status: 'open', authorId: reporterA });
  });

  it('TC-03: a duplicate with a DIFFERENT reason is also rejected; original unchanged', async () => {
    expect((await create(cookieA)).status).toBe(201);
    const original = structuredClone([...reports]);
    const duplicate = await create(cookieA, assetId, 'spam');
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ error: 'You have already reported this asset' });
    expect([...reports]).toEqual(original);
  });

  it('TC-04: second user can report the SAME asset independently', async () => {
    expect((await create(cookieA)).status).toBe(201);
    expect((await create(cookieB)).status).toBe(201);
    expect(reports.size).toBe(2);
    expect(new Set([...reports.values()].map((r) => r.authorId))).toEqual(new Set([reporterA, reporterB]));
  });

  it('TC-05: same user can report a DIFFERENT asset', async () => {
    const another = seedAsset(ownerId);
    expect((await create(cookieA)).status).toBe(201);
    expect((await create(cookieA, another.id)).status).toBe(201);
    expect(reports.size).toBe(2);
  });

  it.each(['rejected', 'resolved'] as const)(
    'TC-06: previous %s report allows a new open report on the same asset', async (status) => {
      expect((await create(cookieA)).status).toBe(201);
      const previous = [...reports.values()][0];
      if (!previous) throw new Error('Fixture missing');
      reports.set(previous.id, { ...previous, status });
      expect((await create(cookieA)).status).toBe(201);
      expect(reports.size).toBe(2);
      expect([...reports.values()].filter((r) => r.status === 'open')).toHaveLength(1);
    },
  );

  it('TC-07: a guest receives 401 and creates no report', async () => {
    const response = await create();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Authentication required.' });
    expect(communityPrisma.report.create).not.toHaveBeenCalled();
    expect(reports.size).toBe(0);
  });

  it('TC-08: an asset owner receives 403 and creates no report', async () => {
    const response = await create(ownerCookie);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'You cannot report your own asset' });
    expect(reports.size).toBe(0);
  });

  it('TC-09: invalid reason receives 400 without creating a report', async () => {
    const response = await create(cookieA, assetId, 'notAReason');
    expect(response.status).toBe(400);
    expect(reports.size).toBe(0);
    expect(communityPrisma.report.create).not.toHaveBeenCalled();
  });

  it('TC-10: unknown asset returns 404 without creating a report', async () => {
    const response = await create(cookieA, randomUUID());
    expect(response.status).toBe(404);
    expect(reports.size).toBe(0);
  });

  it('TC-11: suspended account receives 403 without creating a report', async () => {
    userStatuses.set(reporterA, 'SUSPENDED');
    const response = await create(cookieA);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'A suspended user cannot report an asset' });
    expect(reports.size).toBe(0);
  });

  it('TC-12: created report is visible in the admin OPEN list; duplicate adds no row', async () => {
    const response = await create(cookieA);
    expect(response.status).toBe(201);
    const created = await response.json() as ReportView;
    expect((await create(cookieA)).status).toBe(409);
    const list = await adminList();
    expect(list.pageInfo.total).toBe(1);
    expect(list.itemList).toHaveLength(1);
    expect(list.itemList[0]).toMatchObject({ id: created.id, status: 'open', authorId: reporterA });
  });
});
