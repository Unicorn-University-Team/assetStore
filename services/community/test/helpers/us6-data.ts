import { randomUUID } from 'node:crypto';
import { SignJWT, importPKCS8 } from 'jose';
import { vi } from 'vitest';
import { HttpError } from '@assetstore/shared';
import type { AuditLog, Report } from '../../src/generated/prisma/client';
import { testEnv as authEnv } from '../../../catalog/test/helpers/test-data';

// US-6 report/accept: community runs for real; its database and the identity service are test doubles.
export const testEnv = { ...authEnv, identityUrl: 'http://127.0.0.1:1', catalogUrl: 'http://127.0.0.1:1' };

export const reports = new Map<string, Report>();
export const auditLog: AuditLog[] = [];
// Confirmed violations per user in the identity double: the set of report ids, so a report counts only once.
export const violations = new Map<string, Set<string>>();

export function seedReport(ownerId: string, status = 'open'): Report {
  const report: Report = {
    id: randomUUID(), assetId: randomUUID(), assetName: 'US-6 reported asset', assetOwnerId: ownerId,
    authorId: randomUUID(), reason: 'spam', status, decidedById: null, decidedAt: null, createdAt: new Date(),
  };
  reports.set(report.id, report);
  return { ...report };
}

type ReportWhere = { id: string; status?: string };

export const communityPrisma = {
  // The test transaction is the client itself; a thrown error leaves the report as it was (see auditLog.create).
  $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => {
    const before = new Map([...reports].map(([id, report]) => [id, { ...report }]));
    try {
      return await work(communityPrisma);
    } catch (error) {
      reports.clear();
      before.forEach((report, id) => reports.set(id, report));
      throw error;
    }
  }),
  report: {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
      const report = reports.get(where.id);
      return report ? { ...report } : null;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: ReportWhere; data: Partial<Report> }) => {
      const report = reports.get(where.id);
      if (!report || (where.status && report.status !== where.status)) return { count: 0 };
      reports.set(report.id, { ...report, ...data });
      return { count: 1 };
    }),
  },
  auditLog: {
    create: vi.fn(async ({ data }: { data: Omit<AuditLog, 'id' | 'createdAt' | 'changes'> }) => {
      const row = { ...data, id: randomUUID(), changes: null, createdAt: new Date() } as AuditLog;
      auditLog.push(row);
      return row;
    }),
  },
};

// identity user/addViolation and user/removeViolation, with the suspension at the fifth violation.
export const identityClient = {
  addViolation: vi.fn(async (userId: string, reportId: string) => {
    const set = violations.get(userId) ?? new Set<string>();
    set.add(reportId);
    violations.set(userId, set);
    return { status: set.size >= 5 ? 'SUSPENDED' : 'ACTIVE', confirmedViolations: set.size };
  }),
  removeViolation: vi.fn(async (userId: string, reportId: string) => {
    violations.get(userId)?.delete(reportId);
  }),
  unavailable() {
    return new HttpError(503, 'Adding the violation to the owner of the asset failed');
  },
};

export async function cookieFor(userId: string, role: 'USER' | 'ADMIN'): Promise<string> {
  const key = await importPKCS8(Buffer.from(testEnv.jwtPrivateKey, 'base64').toString('utf8'), 'RS256');
  const token = await new SignJWT({ role }).setProtectedHeader({ alg: 'RS256' }).setSubject(userId)
    .setIssuedAt().setExpirationTime('5m').sign(key);
  return `access_token=${token}`;
}
