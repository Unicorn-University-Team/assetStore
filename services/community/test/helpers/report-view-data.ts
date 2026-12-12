import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { HttpError } from '@assetstore/shared';
import type { Report } from '../../src/generated/prisma/client';
import { testEnv as authEnv } from '../../../catalog/test/helpers/test-data';

// report/list and report/get: community runs for real; its database, identity and catalog are test doubles.
export const testEnv = { ...authEnv, identityUrl: 'http://127.0.0.1:1', catalogUrl: 'http://127.0.0.1:1' };

export const reports = new Map<string, Report>();
// identity double: username and status per user id; a user missing here does not exist (deleted).
export const users = new Map<string, { username: string; status: string }>();
// catalog double: ids of the assets that still exist.
export const assets = new Set<string>();
export const outage = { identity: false, catalog: false };

export function seedReport(fields: Partial<Report> = {}): Report {
  const report: Report = {
    id: randomUUID(), assetId: randomUUID(), assetName: 'Reported asset', assetOwnerId: randomUUID(),
    authorId: randomUUID(), reason: 'spam', status: 'open', decidedById: null, decidedAt: null,
    createdAt: new Date(Date.now() - reports.size), ...fields,
  };
  reports.set(report.id, report);
  return { ...report };
}

function matches(report: Report, where: { status?: string; assetOwnerId?: string }): boolean {
  return (!where.status || report.status === where.status) && (!where.assetOwnerId || report.assetOwnerId === where.assetOwnerId);
}

export const communityPrisma = {
  $transaction: vi.fn(async (queries: Promise<unknown>[]) => Promise.all(queries)),
  report: {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
      const report = reports.get(where.id);
      return report ? { ...report } : null;
    }),
    findMany: vi.fn(async ({ where, skip, take }: { where: object; skip: number; take: number }) =>
      [...reports.values()].filter((report) => matches(report, where))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(skip, skip + take)),
    count: vi.fn(async ({ where }: { where: object }) => [...reports.values()].filter((report) => matches(report, where)).length),
  },
};

export const identityClient = {
  // Like the real client: best effort, an outage gives no names.
  usernames: vi.fn(async (ids: (string | null)[]) => {
    const names = new Map<string, string>();
    if (outage.identity) return names;
    for (const id of ids) {
      const user = id ? users.get(id) : undefined;
      if (id && user) names.set(id, user.username);
    }
    return names;
  }),
  // Like the real client: an outage is an error, an unknown user is null.
  status: vi.fn(async (id: string) => {
    if (outage.identity) throw new HttpError(503, 'identity is not available');
    return users.get(id)?.status ?? null;
  }),
};

export const catalogClient = {
  assetExists: vi.fn(async (id: string) => {
    if (outage.catalog) throw new HttpError(503, 'catalog is not available');
    return assets.has(id);
  }),
};
