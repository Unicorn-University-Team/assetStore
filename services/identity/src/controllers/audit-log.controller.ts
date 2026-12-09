import type { Request, Response } from "express";
import { compareAuditLogItems, encodeAuditCursor, parseAuditLogQuery } from "@assetstore/shared";
import { AuditClient } from "../clients/audit.client";
import { AuditLogModel } from "../models/audit-log.model";
import { UserModel } from "../models/user.model";

// Admin only (routes/audit-log.routes.ts). Every service keeps its own audit_log table (README, Audit log), so identity
// asks catalog and community for their entries, adds its own and merges them, newest first.
export const AuditLogController = {
  // GET /api/audit-log?limit=&cursor=&action=&objectType=&objectId=&actorId=
  //   -> { itemList: [{ id, service, action, objectType, objectId, actorId, actorName, changes, createdAt }],
  //        pageInfo: { limit, nextCursor } }
  // nextCursor is null at the end; pass it as ?cursor= to get the next (older) page. actorName is null when the
  // actor is unknown or the account no longer exists.
  async list(req: Request, res: Response) {
    const query = parseAuditLogQuery(req.query);
    const [own, others] = await Promise.all([AuditLogModel.list(query), AuditClient.fromOtherServices(query)]);
    const sources = [own, ...others];
    const merged = sources.flat().sort(compareAuditLogItems);
    const page = merged.slice(0, query.limit);
    // Each source returned at most `limit` entries; a full source may still have older ones.
    const hasMore = merged.length > query.limit || sources.some((source) => source.length === query.limit);

    const actorIds = [...new Set(page.flatMap((item) => (item.actorId ? [item.actorId] : [])))];
    const actors = new Map((actorIds.length ? await UserModel.findUsernames(actorIds) : []).map((user) => [user.id, user.username]));

    res.json({
      itemList: page.map((item) => ({ ...item, actorName: item.actorId ? (actors.get(item.actorId) ?? null) : null })),
      pageInfo: { limit: query.limit, nextCursor: hasMore && page.length > 0 ? encodeAuditCursor(page[page.length - 1]!) : null },
    });
  },
};
