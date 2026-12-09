// Code shared by all backend services (services/*). Import as: import { HttpError } from '@assetstore/shared';
// After a change here: npm run build -w @assetstore/shared (or npm run dev -w @assetstore/shared to rebuild on save).
export { requiredEnv } from './env';
export { errorHandler } from './errorHandler';
export { HttpError } from './HttpError';
export { notFound } from './notFound';
export { callService, type CallServiceOptions } from './callService';
export { INTERNAL_KEY_HEADER, requireInternalKey } from './internalKey';
export { mailerTries, sendMailerEvent, type MailerEventOptions } from './mailer';
export { verifyAccessToken, type PublicKey } from './auth/jwt';
export { requireAuth } from './auth/requireAuth';
export { requireRole } from './auth/requireRole';
export {
  AUDIT_LOG_DEFAULT_LIMIT, AUDIT_LOG_MAX_LIMIT, auditLogQueryString, compareAuditLogItems, encodeAuditCursor,
  parseAuditLogQuery, type AuditCursor, type AuditLogItem, type AuditLogQuery,
} from './auditLog';
