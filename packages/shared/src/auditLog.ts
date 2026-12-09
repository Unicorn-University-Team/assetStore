import { HttpError } from './HttpError';

// Reading the audit log (README, Audit log). Every service keeps its own audit_log table; identity merges them for
// the admin (GET /api/audit-log). The helpers here are the same for all services: how the query is read and how the
// cursor works. They know nothing about Prisma, so each service's AuditLogModel runs its own query.

export const AUDIT_LOG_DEFAULT_LIMIT = 50;
export const AUDIT_LOG_MAX_LIMIT = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORD = /^[A-Za-z]{1,30}$/;

// A position in the log, newest first: entries older than (createdAt, id) come next.
export type AuditCursor = { createdAt: Date; id: string };

export type AuditLogQuery = {
  limit: number;
  cursor: AuditCursor | null;
  action: string | null;
  objectType: string | null;
  objectId: string | null;
  actorId: string | null;
};

// One entry as the API shows it. `service` says which database it came from.
export type AuditLogItem = {
  id: string;
  service: 'identity' | 'catalog' | 'community';
  action: string;
  objectType: string;
  objectId: string;
  actorId: string | null;
  changes: unknown;
  createdAt: string;
};

export function encodeAuditCursor(item: { createdAt: string; id: string }): string {
  return Buffer.from(`${item.createdAt}|${item.id}`).toString('base64url');
}

function decodeAuditCursor(value: string): AuditCursor {
  const [iso, id] = Buffer.from(value, 'base64url').toString().split('|');
  const createdAt = new Date(iso ?? '');
  if (!iso || !id || Number.isNaN(createdAt.getTime()) || !UUID.test(id)) {
    throw new HttpError(400, '"cursor" is not valid');
  }
  return { createdAt, id: id.toLowerCase() };
}

function readOptional(field: string, value: unknown, valid: (text: string) => boolean): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !valid(value)) throw new HttpError(400, `"${field}" is not valid`);
  return value;
}

// ?limit=&cursor=&action=&objectType=&objectId=&actorId=. Throws HttpError 400 for a bad value.
export function parseAuditLogQuery(query: Record<string, unknown>): AuditLogQuery {
  let limit = AUDIT_LOG_DEFAULT_LIMIT;
  if (query.limit !== undefined) {
    const raw = query.limit;
    limit = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > AUDIT_LOG_MAX_LIMIT) {
      throw new HttpError(400, `"limit" must be an integer from 1 to ${AUDIT_LOG_MAX_LIMIT}`);
    }
  }
  const cursor = readOptional('cursor', query.cursor, () => true);
  const objectId = readOptional('objectId', query.objectId, (text) => UUID.test(text));
  const actorId = readOptional('actorId', query.actorId, (text) => UUID.test(text));
  return {
    limit,
    cursor: cursor === null ? null : decodeAuditCursor(cursor),
    action: readOptional('action', query.action, (text) => WORD.test(text)),
    objectType: readOptional('objectType', query.objectType, (text) => WORD.test(text)),
    objectId: objectId?.toLowerCase() ?? null,
    actorId: actorId?.toLowerCase() ?? null,
  };
}

// Newest first; the id breaks a tie between entries written in the same millisecond.
export function compareAuditLogItems(a: AuditLogItem, b: AuditLogItem): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}

// The query string for GET /internal/audit-log of another service (same parameters as above).
export function auditLogQueryString(query: AuditLogQuery): string {
  const params = new URLSearchParams({ limit: String(query.limit) });
  if (query.cursor) params.set('cursor', encodeAuditCursor({ createdAt: query.cursor.createdAt.toISOString(), id: query.cursor.id }));
  for (const field of ['action', 'objectType', 'objectId', 'actorId'] as const) {
    if (query[field] !== null) params.set(field, query[field]);
  }
  return params.toString();
}
