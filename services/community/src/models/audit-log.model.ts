import { HttpError, type AuditLogItem, type AuditLogQuery } from '@assetstore/shared';
import { prisma } from '../db/prisma';
import type { Prisma } from '../generated/prisma/client';

// Actions this service writes to the audit log (README, Audit log): US-6 accept and US-7 deny a report.
export const AUDIT_ACTIONS = ['reportResolved', 'reportRejected'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditLogEntry = {
  action: AuditAction;
  objectType: 'report';
  objectId: string;
  // Who did it (the admin).
  actorId: string;
};

export const AuditLogModel = {
  // Takes the transaction client (tx), not the global prisma: the entry must be part of the same transaction as
  // the action, so that a failed write undoes the action too (README, Audit log, rule 1).
  async create(tx: Prisma.TransactionClient, entry: AuditLogEntry): Promise<void> {
    try {
      await tx.auditLog.create({
        data: {
          action: entry.action,
          objectType: entry.objectType,
          objectId: entry.objectId,
          actorId: entry.actorId ?? null,
        },
      });
    } catch (error) {
      console.error('Writing to the audit log failed', error);
      throw new HttpError(500, 'Writing to the audit log failed.');
    }
  },

  // Reading for the admin (GET /api/audit-log through identity): newest first, one page after the cursor.
  async list(query: AuditLogQuery): Promise<AuditLogItem[]> {
    const rows = await prisma.auditLog.findMany({
      where: {
        ...(query.action !== null && { action: query.action }),
        ...(query.objectType !== null && { objectType: query.objectType }),
        ...(query.objectId !== null && { objectId: query.objectId }),
        ...(query.actorId !== null && { actorId: query.actorId }),
        ...(query.cursor !== null && {
          OR: [
            { createdAt: { lt: query.cursor.createdAt } },
            { createdAt: query.cursor.createdAt, id: { lt: query.cursor.id } },
          ],
        }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return rows.map((row) => ({
      id: row.id,
      service: 'community',
      action: row.action,
      objectType: row.objectType,
      objectId: row.objectId,
      actorId: row.actorId,
      changes: row.changes,
      createdAt: row.createdAt.toISOString(),
    }));
  },
};
