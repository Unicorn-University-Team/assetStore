import { auditLogQueryString, callService, type AuditLogItem, type AuditLogQuery } from '@assetstore/shared';
import { env } from '../config/env';

// Audit entries kept by catalog and community (their own audit_log tables). Throws HttpError 503/502 when one of them
// is down: the admin gets an error rather than a log with a silent gap (see callService).
export const AuditClient = {
  async fromOtherServices(query: AuditLogQuery): Promise<AuditLogItem[][]> {
    const path = `/internal/audit-log?${auditLogQueryString(query)}`;
    const options = { internalKey: env.internalKey };
    const [catalog, community] = await Promise.all([
      callService<{ itemList: AuditLogItem[] }>(env.catalogUrl, path, options),
      callService<{ itemList: AuditLogItem[] }>(env.communityUrl, path, options),
    ]);
    return [catalog.itemList, community.itemList];
  },
};
