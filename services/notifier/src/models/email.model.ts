import { prisma } from '../db/prisma';
import { eventKey, type ReportEvent } from '../events';
import type { Event, Email } from '../generated/prisma/client';
import type { RenderedEmail } from '../letters';

// Retries: 1 min, 5 min, 15 min, 1 h, 3 h, 6 h; after the last one the event or e-mail is "failed".
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000, 6 * 60 * 60_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
// How many rows one round of the worker takes.
const BATCH = 20;
// A claimed e-mail is not due again for this long, so a second notifier (a deploy that briefly runs two) does not
// send it too. If the process dies between sending and saving "sent", the e-mail goes again after this time.
const CLAIM_MS = 10 * 60_000;

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500);
}

// After a failed attempt: try again later, or give up after MAX_ATTEMPTS.
function afterFailure(attempts: number, error: unknown, now: Date) {
  const done = attempts + 1;
  const delay = RETRY_DELAYS_MS[done - 1];
  return delay === undefined
    ? { status: 'failed', attempts: done, lastError: errorText(error) }
    : { attempts: done, lastError: errorText(error), nextAttemptAt: new Date(now.getTime() + delay) };
}

export interface NewEmail extends RenderedEmail {
  userId: string;
  toAddress: string;
}

export const EventModel = {
  // Stores the event once; the same report and type again -> false (already stored).
  async add(event: ReportEvent): Promise<boolean> {
    const { count } = await prisma.event.createMany({
      data: [{ type: event.type, key: eventKey(event), payload: event as object }],
      skipDuplicates: true,
    });
    return count === 1;
  },

  async due(now: Date): Promise<Event[]> {
    return prisma.event.findMany({
      where: { status: 'pending', nextAttemptAt: { lte: now } },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
  },

  // Saves the e-mails of the event and marks it done, both or nothing. The e-mails are due at `now`, so the same
  // round of the worker sends them.
  async done(event: Event, emails: NewEmail[], now: Date): Promise<void> {
    await prisma.$transaction([
      prisma.email.createMany({
        data: emails.map((email) => ({ ...email, eventId: event.id, nextAttemptAt: now })),
        skipDuplicates: true,
      }),
      prisma.event.update({ where: { id: event.id }, data: { status: 'done', processedAt: now, lastError: null } }),
    ]);
  },

  async failed(event: Event, error: unknown, now: Date): Promise<void> {
    await prisma.event.update({ where: { id: event.id }, data: afterFailure(event.attempts, error, now) });
  },
};

export const EmailModel = {
  async due(now: Date): Promise<Email[]> {
    return prisma.email.findMany({
      where: { status: 'pending', nextAttemptAt: { lte: now } },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
  },

  // Takes the e-mail for this round: true only for the one worker that moved its time on first.
  async claim(email: Email, now: Date): Promise<boolean> {
    const { count } = await prisma.email.updateMany({
      where: { id: email.id, status: 'pending', nextAttemptAt: email.nextAttemptAt },
      data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) },
    });
    return count === 1;
  },

  async sent(email: Email, now: Date): Promise<void> {
    await prisma.email.update({
      where: { id: email.id },
      data: { status: 'sent', sentAt: now, attempts: email.attempts + 1, lastError: null },
    });
  },

  async failed(email: Email, error: unknown, now: Date): Promise<void> {
    await prisma.email.update({ where: { id: email.id }, data: afterFailure(email.attempts, error, now) });
  },

};
