import { IdentityClient, type Contact } from './clients/identity.client';
import { env } from './config/env';
import type { ReportEvent } from './events';
import { lettersFor, render } from './letters';
import type { Mailer } from './mailer';
import { EmailModel, EventModel, type NewEmail } from './models/email.model';

// Step 1: event -> e-mails. Asks identity for the addresses; when identity is down, the event waits and is retried.
export async function processEvents(now = new Date()): Promise<void> {
  for (const event of await EventModel.due(now)) {
    try {
      await EventModel.done(event, await emailsFor(event.payload as unknown as ReportEvent), now);
    } catch (error) {
      console.error(`Event ${event.key} failed (attempt ${event.attempts + 1}):`, error);
      await EventModel.failed(event, error, now);
    }
  }
}

async function emailsFor(event: ReportEvent): Promise<NewEmail[]> {
  const letters = lettersFor(event, env.siteUrl);
  const { report } = event;

  const users = await IdentityClient.contacts([report.authorId, report.assetOwnerId]);
  const byId = new Map(users.map((user) => [user.id, user]));
  const admins = letters.some((letter) => letter.audience === 'admins') ? await IdentityClient.admins() : [];

  const emails: NewEmail[] = [];
  const seen = new Set<string>();
  for (const letter of letters) {
    const recipients: (Contact | undefined)[] =
      letter.audience === 'author'
        ? [byId.get(report.authorId)]
        : letter.audience === 'owner'
          ? [byId.get(report.assetOwnerId)]
          : // An admin who reported the asset already gets the author's letter.
            admins.filter((admin) => admin.id !== report.authorId);
    for (const user of recipients) {
      // A deleted user has no contact any more; one letter per user and event.
      if (!user || seen.has(user.id)) continue;
      seen.add(user.id);
      emails.push({ userId: user.id, toAddress: user.email, ...render(letter, user.username) });
    }
  }
  return emails;
}

// Step 2: send the e-mails that are due. A failed one is retried later with a growing delay.
export async function sendEmails(mailer: Mailer, now = new Date()): Promise<void> {
  for (const email of await EmailModel.due(now)) {
    if (!(await EmailModel.claim(email, now))) continue;
    try {
      await mailer.send({ to: email.toAddress, subject: email.subject, text: email.text, html: email.html });
      await EmailModel.sent(email, now);
    } catch (error) {
      // The user id, not the address: logs should not collect e-mail addresses.
      console.error(`E-mail ${email.id} to user ${email.userId} failed (attempt ${email.attempts + 1}):`, error);
      await EmailModel.failed(email, error, now);
    }
  }
}

// Runs both steps every env.pollMs, one round at a time. Returns a function that stops it and waits until the round
// in progress is finished, so a stopped container does not cut off an e-mail between sending and saving "sent".
export function startWorker(mailer: Mailer): () => Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let running: Promise<void> = Promise.resolve();
  const round = async () => {
    try {
      await processEvents();
      await sendEmails(mailer);
    } catch (error) {
      // For example the database is down; the next round tries again.
      console.error('Notifier round failed:', error);
    }
    if (!stopped) timer = setTimeout(() => { running = round(); }, env.pollMs);
  };
  timer = setTimeout(() => { running = round(); }, 0);
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
