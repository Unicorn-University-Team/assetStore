import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@assetstore/shared';
import { close, request, serve } from '../../catalog/test/helpers/http';
import { auditLog, communityPrisma, cookieFor, identityClient, reports, seedReport, violations } from './helpers/us6-data';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/us6-data.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/us6-data.js')).communityPrisma }));
vi.mock('../src/clients/identity.client', async () => ({ IdentityClient: (await import('./helpers/us6-data.js')).identityClient }));

// Accepting asks catalog whether the asset still exists (AM report/accept, US-6).
const catalogClient = vi.hoisted(() => ({ assetExists: vi.fn(), assetSummaries: vi.fn() }));
vi.mock('../src/clients/catalog.client', () => ({ CatalogClient: catalogClient }));

import { app } from '../src/app';

describe('US-6 — admin accepts a report (AM report/accept)', () => {
  let community: Awaited<ReturnType<typeof serve>>;
  let adminId: string;
  let ownerId: string;
  let admin: string;

  beforeAll(async () => { community = await serve(app); });
  afterAll(async () => { if (community) await close(community.server); });

  beforeEach(async () => {
    vi.clearAllMocks();
    catalogClient.assetExists.mockResolvedValue(true);
    reports.clear();
    auditLog.length = 0;
    violations.clear();
    adminId = randomUUID();
    ownerId = randomUUID();
    admin = await cookieFor(adminId, 'ADMIN');
  });

  function accept(id: string, cookie = admin) {
    return request(community.url, `/api/reports/${id}/accept`, { method: 'POST', headers: { Cookie: cookie } });
  }

  it('TC-US6-01: open report becomes resolved, the owner gets one violation, reportResolved is logged', async () => {
    const report = seedReport(ownerId);
    const response = await accept(report.id);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: report.id, status: 'resolved', decidedById: adminId, assetOwnerId: ownerId,
      assetOwnerStatus: 'ACTIVE', assetOwnerConfirmedViolations: 1,
    });
    expect(reports.get(report.id)).toMatchObject({ status: 'resolved', decidedById: adminId, decidedAt: expect.any(Date) });
    expect(identityClient.addViolation).toHaveBeenCalledExactlyOnceWith(ownerId, report.id);
    expect(auditLog).toEqual([expect.objectContaining({ action: 'reportResolved', objectType: 'report', objectId: report.id, actorId: adminId })]);
  });

  it('TC-US6-02: a closed report is not accepted again and no violation is added', async () => {
    for (const status of ['resolved', 'rejected']) {
      const report = seedReport(ownerId, status);
      const response = await accept(report.id);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: `The report is already ${status}` });
    }
    expect(identityClient.addViolation).not.toHaveBeenCalled();
    expect(auditLog).toEqual([]);
  });

  it('TC-US6-03: a normal user is refused and nothing changes', async () => {
    const report = seedReport(ownerId);
    const response = await accept(report.id, await cookieFor(randomUUID(), 'USER'));
    expect(response.status).toBe(403);
    expect(reports.get(report.id)?.status).toBe('open');
    expect(identityClient.addViolation).not.toHaveBeenCalled();
  });

  it('TC-US6-04: without login 401, unknown or malformed report id 404', async () => {
    const report = seedReport(ownerId);
    const anonymous = await request(community.url, `/api/reports/${report.id}/accept`, { method: 'POST' });
    expect(anonymous.status).toBe(401);
    expect((await accept(randomUUID())).status).toBe(404);
    expect((await accept('not-a-uuid')).status).toBe(404);
    expect(identityClient.addViolation).not.toHaveBeenCalled();
  });

  it('TC-US6-05: the fifth accepted report suspends the owner', async () => {
    let last: Record<string, unknown> = {};
    for (let i = 1; i <= 5; i++) {
      const response = await accept(seedReport(ownerId).id);
      expect(response.status).toBe(200);
      last = await response.json() as Record<string, unknown>;
      expect(last.assetOwnerConfirmedViolations).toBe(i);
    }
    expect(last.assetOwnerStatus).toBe('SUSPENDED');
  });

  it('TC-US6-06: identity unavailable → 503 and the report stays open', async () => {
    const report = seedReport(ownerId);
    identityClient.addViolation.mockRejectedValueOnce(identityClient.unavailable());
    const response = await accept(report.id);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Adding the violation to the owner of the asset failed' });
    expect(reports.get(report.id)?.status).toBe('open');
    expect(auditLog).toEqual([]);
  });

  it('TC-US6-07: audit log failure → 500, the report stays open and the violation is taken back', async () => {
    const report = seedReport(ownerId);
    communityPrisma.auditLog.create.mockRejectedValueOnce(new Error('audit log down'));
    const response = await accept(report.id);
    expect(response.status).toBe(500);
    expect(reports.get(report.id)?.status).toBe('open');
    expect(identityClient.removeViolation).toHaveBeenCalledExactlyOnceWith(ownerId, report.id);
    expect(violations.get(ownerId)?.size ?? 0).toBe(0);
  });

  it('TC-US6-08: report resolved by another admin meanwhile → 409 and the violation stays', async () => {
    const report = seedReport(ownerId);
    // The other admin's accept lands between our check and our transaction.
    identityClient.addViolation.mockImplementationOnce(async (userId: string, reportId: string) => {
      reports.set(reportId, { ...reports.get(reportId)!, status: 'resolved', decidedById: randomUUID(), decidedAt: new Date() });
      violations.set(userId, new Set([reportId]));
      return { status: 'ACTIVE', confirmedViolations: 1 };
    });
    const response = await accept(report.id);
    expect(response.status).toBe(409);
    expect(identityClient.removeViolation).not.toHaveBeenCalled();
    expect(violations.get(ownerId)?.size).toBe(1);
  });

  it('TC-US6-09: report denied by another admin meanwhile → 409 and the violation is taken back', async () => {
    const report = seedReport(ownerId);
    identityClient.addViolation.mockImplementationOnce(async (userId: string, reportId: string) => {
      reports.set(reportId, { ...reports.get(reportId)!, status: 'rejected', decidedById: randomUUID(), decidedAt: new Date() });
      violations.set(userId, new Set([reportId]));
      return { status: 'ACTIVE', confirmedViolations: 1 };
    });
    const response = await accept(report.id);
    expect(response.status).toBe(409);
    expect(identityClient.removeViolation).toHaveBeenCalledExactlyOnceWith(ownerId, report.id);
    expect(violations.get(ownerId)?.size ?? 0).toBe(0);
  });

  it('TC-US6-10: report deleted meanwhile (with its asset) → 404 and the violation is taken back', async () => {
    const report = seedReport(ownerId);
    identityClient.addViolation.mockImplementationOnce(async (userId: string, reportId: string) => {
      reports.delete(reportId);
      violations.set(userId, new Set([reportId]));
      return { status: 'ACTIVE', confirmedViolations: 1 };
    });
    const response = await accept(report.id);
    expect(response.status).toBe(404);
    expect(identityClient.removeViolation).toHaveBeenCalledExactlyOnceWith(ownerId, report.id);
    expect(violations.get(ownerId)?.size ?? 0).toBe(0);
  });

  it('TC-US6-11: the asset no longer exists → 409, no violation is added and the report stays open', async () => {
    const report = seedReport(ownerId);
    catalogClient.assetExists.mockResolvedValueOnce(false);
    const response = await accept(report.id);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'The reported asset no longer exists, so the report cannot be accepted' });
    expect(reports.get(report.id)?.status).toBe('open');
    expect(identityClient.addViolation).not.toHaveBeenCalled();
    expect(auditLog).toEqual([]);
  });

  it('TC-US6-12: catalog unavailable → its error is passed on, nothing changes', async () => {
    const report = seedReport(ownerId);
    catalogClient.assetExists.mockRejectedValueOnce(new HttpError(503, 'Catalog is unavailable'));
    const response = await accept(report.id);
    expect(response.status).toBe(503);
    expect(reports.get(report.id)?.status).toBe('open');
    expect(identityClient.addViolation).not.toHaveBeenCalled();
  });
});
