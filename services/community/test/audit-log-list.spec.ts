import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAuditLogQuery } from '@assetstore/shared';

// AuditLogModel.list backs GET /internal/audit-log (identity merges the entries for the admin, README, Audit log).
const findMany = vi.hoisted(() => vi.fn());
vi.mock('../src/db/prisma', () => ({ prisma: { auditLog: { findMany } } }));

import { AuditLogModel } from '../src/models/audit-log.model';

const ID = '40000000-0000-4000-8000-000000000001';

describe('AuditLogModel.list', () => {
  beforeEach(() => { findMany.mockReset(); findMany.mockResolvedValue([]); });

  it('newest first, one page, no filter by default', async () => {
    await AuditLogModel.list(parseAuditLogQuery({}));
    expect(findMany).toHaveBeenCalledWith({
      where: {}, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50,
    });
  });

  it('filters and cursor go into the query; the id breaks a tie in the same millisecond', async () => {
    const cursor = Buffer.from(`2026-12-02T10:00:00.000Z|${ID}`).toString('base64url');
    await AuditLogModel.list(parseAuditLogQuery({ action: 'reportResolved', objectType: 'report', limit: '5', cursor }));
    const arg = findMany.mock.calls[0]![0];
    expect(arg.take).toBe(5);
    expect(arg.where).toEqual({
      action: 'reportResolved',
      objectType: 'report',
      OR: [
        { createdAt: { lt: new Date('2026-12-02T10:00:00.000Z') } },
        { createdAt: new Date('2026-12-02T10:00:00.000Z'), id: { lt: ID } },
      ],
    });
  });

  it('maps rows to the API shape with the service name', async () => {
    findMany.mockResolvedValue([{
      id: ID, action: 'reportResolved', objectType: 'report', objectId: ID, actorId: null, changes: null,
      createdAt: new Date('2026-12-02T10:00:00.000Z'),
    }]);
    expect(await AuditLogModel.list(parseAuditLogQuery({}))).toEqual([{
      id: ID, service: 'community', action: 'reportResolved', objectType: 'report', objectId: ID,
      actorId: null, changes: null, createdAt: '2026-12-02T10:00:00.000Z',
    }]);
  });
});
