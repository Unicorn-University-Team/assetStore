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

export type AuditLogFilter = { action: string; objectType: string; objectId: string; actorId: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// The backend answers 400 for anything but a uuid, so the page checks first.
export function isAuditId(value: string): boolean {
  return value === '' || UUID.test(value)
}

// Newest first; pass nextCursor of the previous page to get the next (older) one.
export async function listAuditLog(
  filter: AuditLogFilter,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<AuditLogPage> {
  const query = new URLSearchParams({ limit: '50' })
  if (filter.action) query.set('action', filter.action)
  if (filter.objectType) query.set('objectType', filter.objectType)
  if (filter.objectId) query.set('objectId', filter.objectId)
  if (filter.actorId) query.set('actorId', filter.actorId)
  if (cursor) query.set('cursor', cursor)
  const response = await apiGet<AuditLogResponse>(`/audit-log?${query}`, signal)
  return { items: response.itemList, nextCursor: response.pageInfo.nextCursor }
}
