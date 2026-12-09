import { HttpError, type AuditLogItem, type AuditLogQuery } from '@assetstore/shared';
import { prisma } from '../db/prisma';
import type { Prisma } from '../generated/prisma/client';

// Actions this service writes to the audit log (README, Audit log): US-8 delete a user.
export const AUDIT_ACTIONS = ['userDeleted'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

// Only ids, no name, e-mail or other personal data (README, Audit log, rule 3).
export type AuditLogEntry = {
  action: AuditAction;
  objectType: 'user';
  objectId: string;
  // Who did it (the admin); null until identity passes the logged-in user here.
  actorId?: string | null;
};

export const AuditLogModel = {
  // Takes the transaction client (tx), not the global prisma: the entry must be part of the same transaction as
  // the user deletion, so that a failed write keeps the user (README, Audit log, rule 3).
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
      // AM user/delete auditLogCreateFailed (the only action of this service).
      throw new HttpError(500, 'Writing to the audit log failed; the account was not deleted.');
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
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit,
    });
    return rows.map((row) => ({
      id: row.id,
      service: "identity",
      action: row.action,
      objectType: row.objectType,
      objectId: row.objectId,
      actorId: row.actorId,
      changes: row.changes,
      createdAt: row.createdAt.toISOString(),
    }));
  },
};
