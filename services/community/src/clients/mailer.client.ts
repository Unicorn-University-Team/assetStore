import { env } from '../config/env';
import type { Report } from '../models/report.model';
import { IdentityClient, type Contact } from './identity.client';

export type ReportEventType = 'reportCreated' | 'reportResolved' | 'reportRejected';
type Role = 'author' | 'owner' | 'admin';

// How long to wait before each try: right away, then after 2 s and 10 s (tests make them shorter).
export const mailerTries = { delaysMs: [0, 2_000, 10_000] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Who gets an e-mail about this change (README, E-maily o reportech). The mailer keeps no users, so the addresses
// come from identity here.
async function recipientsFor(type: ReportEventType, report: Report) {
  const ids = type === 'reportResolved' ? [report.authorId, report.assetOwnerId] : [report.authorId];
  const [users, admins] = await Promise.all([
    IdentityClient.contacts(ids),
    type === 'reportCreated' ? IdentityClient.admins() : Promise.resolve([] as Contact[]),
  ]);
  const byId = new Map(users.map((user) => [user.id, user]));
  const people: [Contact | undefined, Role][] = [
    [byId.get(report.authorId), 'author'],
    ...(type === 'reportResolved' ? [[byId.get(report.assetOwnerId), 'owner'] as [Contact | undefined, Role]] : []),
    ...admins.map((admin) => [admin, 'admin'] as [Contact, Role]),
  ];
  // A deleted user has no contact any more.
  return people
    .filter((entry): entry is [Contact, Role] => entry[0] !== undefined)
    .map(([user, role]) => ({ userId: user.id, email: user.email, username: user.username, role }));
}

// Tells the mailer (separate service on the VPS, repo assetStore-mailer) that a report changed. Not awaited by the
// caller and never throws: an e-mail must not fail or slow down the report itself. Tries three times when identity
// or the mailer is unavailable; the mailer ignores a repeated event. Empty MAILER_URL or MAILER_API_KEY = e-mails off.
export const MailerClient = {
  async reportChanged(
    type: ReportEventType,
    report: Report,
    assetOwner?: { status: string; confirmedViolations: number },
  ): Promise<void> {
    if (!env.mailerUrl || !env.mailerApiKey) return;
    let lastError: unknown;
    for (const delay of mailerTries.delaysMs) {
      if (delay) await sleep(delay);
      try {
        const body = {
          type,
          report: { id: report.id, assetId: report.assetId, assetName: report.assetName, reason: report.reason },
          assetOwner,
          recipients: await recipientsFor(type, report),
        };
        const response = await fetch(`${env.mailerUrl.replace(/\/+$/, '')}/v1/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.mailerApiKey}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(5_000),
        });
        if (response.ok) return;
        lastError = new Error(`mailer answered ${response.status}: ${await response.text()}`);
        // 4xx = our request is wrong (or the key is): trying again will not help.
        if (response.status < 500) break;
      } catch (error) {
        lastError = error;
      }
    }
    console.error(`Could not hand ${type} of report ${report.id} to the mailer:`, lastError);
  },
};
