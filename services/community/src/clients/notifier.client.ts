import { callService } from '@assetstore/shared';
import { env } from '../config/env';
import type { Report } from '../models/report.model';

export type ReportEventType = 'reportCreated' | 'reportResolved' | 'reportRejected';

// Tells notifier that a report changed; notifier e-mails the people concerned (README, E-maily o reportech).
// Best effort and not awaited by the caller: an e-mail must never fail or slow down the report itself.
// A failure is only logged (callService logs the details). Empty NOTIFIER_URL = e-mails are off.
export const NotifierClient = {
  async reportChanged(
    type: ReportEventType,
    report: Report,
    assetOwner?: { status: string; confirmedViolations: number },
  ): Promise<void> {
    if (!env.notifierUrl) return;
    const body = {
      type,
      report: {
        id: report.id,
        assetId: report.assetId,
        assetName: report.assetName,
        reason: report.reason,
        authorId: report.authorId,
        assetOwnerId: report.assetOwnerId,
      },
      assetOwner,
    };
    await callService(env.notifierUrl, '/internal/events', {
      internalKey: env.internalKey,
      method: 'POST',
      body,
    }).catch(() => console.error(`Could not tell notifier about ${type} of report ${report.id}`));
  },
};
