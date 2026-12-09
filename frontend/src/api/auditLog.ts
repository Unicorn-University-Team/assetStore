import { apiGet } from './client'

// Actions the services write to the audit log (README, Audit log): AUDIT_ACTIONS in each services/*/src/models/audit-log.model.ts.
export const AUDIT_ACTIONS = [
  'assetCreated', 'assetUpdated', 'assetDeleted', 'reportResolved', 'reportRejected', 'userDeleted',
] as const
export const AUDIT_OBJECT_TYPES = ['asset', 'report', 'user'] as const

// Mirrors the entries of GET /api/audit-log (services/identity/src/controllers/audit-log.controller.ts).
export type AuditLogEntry = {
  id: string
  service: 'identity' | 'catalog' | 'community'
  action: string
  objectType: string
  objectId: string
  actorId: string | null
  actorName: string | null // null: an older entry without an actor, or the account no longer exists
  changes: Record<string, { old: unknown; new: unknown }> | null // only assetUpdated
  createdAt: string
}

type AuditLogResponse = {
  itemList: AuditLogEntry[]
  pageInfo: { limit: number; nextCursor: string | null }
}

export type AuditLogPage = { items: AuditLogEntry[]; nextCursor: string | null }

export type AuditLogFilter = { action: string; objectType: string }

// Newest first; pass nextCursor of the previous page to get the next (older) one.
export async function listAuditLog(
  filter: AuditLogFilter,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<AuditLogPage> {
  const query = new URLSearchParams({ limit: '50' })
  if (filter.action) query.set('action', filter.action)
  if (filter.objectType) query.set('objectType', filter.objectType)
  if (cursor) query.set('cursor', cursor)
  const response = await apiGet<AuditLogResponse>(`/audit-log?${query}`, signal)
  return { items: response.itemList, nextCursor: response.pageInfo.nextCursor }
}
