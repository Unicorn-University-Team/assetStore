import { randomUUID } from 'node:crypto';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from '../../identity/test/helpers/http';
import { identityDb, resetAll, seedUser, testEnv as identityEnv } from '../../identity/test/helpers/us8-data';

// identity runs for real on the in-memory database of the US-8 tests; the mailer (separate repo, assetStore-mailer)
// is a fake that records what community sends it.
vi.mock('../../identity/src/config/env', async () => ({ env: (await import('../../identity/test/helpers/us8-data.js')).testEnv }));
vi.mock('../../identity/src/db/prisma', async () => ({ prisma: (await import('../../identity/test/helpers/us8-data.js')).identityDb }));
// community reads the same env object, extended below with the mailer settings.
vi.mock('../src/config/env', async () => ({ env: (await import('../../identity/test/helpers/us8-data.js')).testEnv }));

import { app as identityApp } from '../../identity/src/app';
import { MailerClient, mailerTries } from '../src/clients/mailer.client';
import type { Report } from '../src/models/report.model';

const testEnv = identityEnv as typeof identityEnv & { mailerUrl: string; mailerApiKey: string };

type Received = { authorization: string | undefined; body: Record<string, unknown> };

describe('E-mails about reports: community -> identity (addresses) -> mailer', () => {
  let identity: Awaited<ReturnType<typeof serve>>;
  let mailer: Awaited<ReturnType<typeof serve>>;
  const received: Received[] = [];
  let answer = 202;
  let authorId: string;
  let ownerId: string;
  let adminId: string;

  beforeAll(async () => {
    const fake = express();
    fake.use(express.json());
    fake.post('/v1/events', (req, res) => {
      received.push({ authorization: req.get('authorization'), body: req.body as Record<string, unknown> });
      res.status(answer).json({ queued: true });
    });
    [identity, mailer] = await Promise.all([serve(identityApp), serve(fake)]);
  });
  afterAll(async () => {
    await Promise.all([identity, mailer].filter(Boolean).map((service) => close(service.server)));
  });

  beforeEach(() => {
    resetAll();
    received.length = 0;
    answer = 202;
    identityEnv.identityUrl = identity.url;
    testEnv.mailerUrl = mailer.url;
    testEnv.mailerApiKey = 'mailer-test-key';
    authorId = seedUser('USER', 'ACTIVE');
    ownerId = seedUser('USER', 'ACTIVE');
    adminId = seedUser('ADMIN', 'ACTIVE');
  });

  const emailOf = (id: string) => String(identityDb.user.rows.find((row) => row.id === id)?.email);

  function report(overrides: Partial<Report> = {}): Report {
    return {
      id: randomUUID(), assetId: randomUUID(), assetName: 'Tree', assetOwnerId: ownerId, authorId,
      reason: 'copyright', status: 'open', createdAt: new Date(), decidedById: null, decidedAt: null,
      ...overrides,
    } as Report;
  }

  it('TC-MAIL-01: a new report goes to the mailer with the author and the admins, and the API key', async () => {
    const created = report();
    await MailerClient.reportChanged('reportCreated', created);
    expect(received).toHaveLength(1);
    expect(received[0]?.authorization).toBe('Bearer mailer-test-key');
    expect(received[0]?.body).toEqual({
      type: 'reportCreated',
      report: { id: created.id, assetId: created.assetId, assetName: 'Tree', reason: 'copyright' },
      recipients: [
        { userId: authorId, email: emailOf(authorId), username: expect.any(String), role: 'author' },
        { userId: adminId, email: emailOf(adminId), username: expect.any(String), role: 'admin' },
      ],
    });
  });

  it('TC-MAIL-02: an accepted report carries the owner and the violation count; a rejected one the author and the owner', async () => {
    await MailerClient.reportChanged('reportResolved', report(), { status: 'ACTIVE', confirmedViolations: 2 });
    expect(received[0]?.body).toMatchObject({
      type: 'reportResolved',
      assetOwner: { status: 'ACTIVE', confirmedViolations: 2 },
      recipients: [{ userId: authorId, role: 'author' }, { userId: ownerId, role: 'owner' }],
    });
    await MailerClient.reportChanged('reportRejected', report());
    expect(received[1]?.body).toMatchObject({
      type: 'reportRejected',
      recipients: [{ userId: authorId, role: 'author' }, { userId: ownerId, role: 'owner' }],
    });
    expect(received[1]?.body).not.toHaveProperty('assetOwner');
  });

  it('TC-MAIL-03: a deleted author is left out, the owner still gets the e-mail', async () => {
    identityDb.user.rows.splice(identityDb.user.rows.findIndex((row) => row.id === authorId), 1);
    await MailerClient.reportChanged('reportRejected', report());
    expect(received[0]?.body).toMatchObject({ recipients: [{ userId: ownerId, role: 'owner' }] });
  });

  it('TC-MAIL-04: the report never fails because of e-mails: mailer down, mailer refusing, or e-mails off', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const delays = mailerTries.delaysMs;
    mailerTries.delaysMs = [0, 1, 1];
    try {
      // 5xx: tried three times, then only logged.
      answer = 503;
      await expect(MailerClient.reportChanged('reportCreated', report())).resolves.toBeUndefined();
      expect(received).toHaveLength(3);

      // 4xx: our request is wrong, no retry.
      received.length = 0;
      answer = 401;
      await expect(MailerClient.reportChanged('reportCreated', report())).resolves.toBeUndefined();
      expect(received).toHaveLength(1);

      // Not running at all.
      testEnv.mailerUrl = 'http://127.0.0.1:1';
      await expect(MailerClient.reportChanged('reportCreated', report())).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledTimes(3);
    } finally {
      mailerTries.delaysMs = delays;
    }

    // E-mails off: nothing is sent.
    received.length = 0;
    testEnv.mailerUrl = '';
    await MailerClient.reportChanged('reportCreated', report());
    expect(received).toHaveLength(0);
  });

  it('TC-MAIL-05: identity /internal/contacts gives addresses by ids or all admins, only with the key', async () => {
    const get = (query: string, key = identityEnv.internalKey) =>
      request(identity.url, `/internal/contacts${query}`, { headers: { 'X-Internal-Key': key } });
    expect(await (await get(`?ids=${authorId},${randomUUID()}`)).json())
      .toEqual({ itemList: [{ id: authorId, username: expect.any(String), email: emailOf(authorId) }] });
    const admins = (await (await get('?role=ADMIN')).json()) as { itemList: { id: string }[] };
    expect(admins.itemList.map((user) => user.id)).toEqual([adminId]);
    expect((await get('?role=USER')).status).toBe(400);
    expect((await get('?ids=nope')).status).toBe(400);
    expect((await get('')).status).toBe(400);
    expect((await get('?role=ADMIN', 'wrong')).status).toBe(401);
  });
});
