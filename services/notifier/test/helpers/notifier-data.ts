import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { testEnv as identityEnv } from '../../../identity/test/helpers/us8-data';
import type { OutgoingEmail, Mailer } from '../../src/mailer';

// identity runs for real on the in-memory database of the US-8 tests (seedUser); notifier gets its own in-memory
// event and email tables below. One env object for identity, notifier and community; URLs are set once they listen.
export const testEnv = Object.assign(identityEnv, {
  notifierUrl: '',
  smtpUrl: '',
  mailFrom: 'Asset Store <support@example.test>',
  siteUrl: 'https://site.example.test',
  pollMs: 1_000_000,
  databaseUrl: 'postgres://unused',
});

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (condition !== null && typeof condition === 'object' && 'lte' in condition) {
      return (row[key] as Date).getTime() <= (condition.lte as Date).getTime();
    }
    if (condition instanceof Date) return (row[key] as Date).getTime() === condition.getTime();
    return row[key] === condition;
  });
}

// Enough of Prisma for src/models/email.model.ts: defaults, unique keys and skipDuplicates like the migration.
function table(defaults: () => Record<string, unknown>, unique: (row: Row) => string) {
  const rows: Row[] = [];
  return {
    rows,
    createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[]; skipDuplicates?: boolean }) => {
      let count = 0;
      for (const item of data) {
        const row = { id: randomUUID(), ...defaults(), ...item } as Row;
        if (rows.some((other) => unique(other) === unique(row))) continue;
        rows.push(row);
        count++;
      }
      return { count };
    }),
    findMany: vi.fn(async ({ where, take }: { where?: Where; take?: number }) =>
      rows.filter((row) => matches(row, where)).slice(0, take).map((row) => ({ ...row }))),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = rows.find((candidate) => candidate.id === where.id);
      if (!row) throw new Error('Record to update not found');
      Object.assign(row, data);
      return { ...row };
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const hit = rows.filter((row) => matches(row, where));
      for (const row of hit) Object.assign(row, data);
      return { count: hit.length };
    }),
  };
}

const queued = () => ({ status: 'pending', attempts: 0, nextAttemptAt: new Date(), lastError: null, createdAt: new Date() });

export const notifierDb = {
  event: table(() => ({ ...queued(), processedAt: null }), (row) => String(row.key)),
  email: table(() => ({ ...queued(), sentAt: null }), (row) => `${row.eventId}:${row.userId}`),
  // Array form only, like src/models/email.model.ts uses it.
  $transaction: vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations)),
  $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
};

export function resetNotifier(): void {
  notifierDb.event.rows.length = 0;
  notifierDb.email.rows.length = 0;
}

// Collects the e-mails instead of sending them; failNext makes the next sends throw like a refusing SMTP server.
export function fakeMailer() {
  const sent: OutgoingEmail[] = [];
  let failures = 0;
  const mailer: Mailer = {
    kind: 'smtp',
    async send(email) {
      if (failures > 0) {
        failures--;
        throw new Error('421 Service not available (test)');
      }
      sent.push(email);
    },
  };
  return { mailer, sent, failNext(times = 1) { failures = times; } };
}
