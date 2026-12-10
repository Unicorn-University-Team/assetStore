import { sendMailerEvent } from '@assetstore/shared';
import { env } from '../config/env';
import type { Report } from '../models/report.model';
import { IdentityClient, type Contact } from './identity.client';

export type ReportEventType = 'reportCreated' | 'reportResolved' | 'reportRejected';
type Role = 'author' | 'owner' | 'admin';

// The tries are shared with identity (welcome e-mail); tests make them shorter through this object.
export { mailerTries } from '@assetstore/shared';

// Who gets an e-mail about this change (README, E-maily (reporty a uvítání)). The mailer keeps no users, so the addresses
// come from identity here.
async function recipientsFor(type: ReportEventType, report: Report) {
  const notifyOwner = type === 'reportResolved' || type === 'reportRejected'
  const ids = notifyOwner ? [report.authorId, report.assetOwnerId] : [report.authorId];
  const [users, admins] = await Promise.all([
    IdentityClient.contacts(ids),
    type === 'reportCreated' ? IdentityClient.admins() : Promise.resolve([] as Contact[]),
  ]);
  const byId = new Map(users.map((user) => [user.id, user]));
  const people: [Contact | undefined, Role][] = [
    [byId.get(report.authorId), 'author'],
    ...(notifyOwner ? [[byId.get(report.assetOwnerId), 'owner'] as [Contact | undefined, Role]] : []),
    ...admins.map((admin) => [admin, 'admin'] as [Contact, Role]),
  ];
  // A deleted user has no contact any more.
  return people
    .filter((entry): entry is [Contact, Role] => entry[0] !== undefined)
    .map(([user, role]) => ({ userId: user.id, email: user.email, username: user.username, role }));
}

// Tells the mailer (separate service on the VPS, repo assetStore-mailer) that a report changed. Not awaited by the
// caller and never throws (sendMailerEvent); the recipients are looked up again on every try, so a short outage of
// identity is retried too. Empty MAILER_URL or MAILER_API_KEY = e-mails off.
export const MailerClient = {
  reportChanged(
    type: ReportEventType,
    report: Report,
    assetOwner?: { status: string; confirmedViolations: number },
  ): Promise<void> {
    return sendMailerEvent({
      url: env.mailerUrl,
      apiKey: env.mailerApiKey,
      label: `${type} of report ${report.id}`,
      body: async () => ({
        type,
        report: { id: report.id, assetId: report.assetId, assetName: report.assetName, reason: report.reason },
        assetOwner,
        recipients: await recipientsFor(type, report),
      }),
    });
  },
};
