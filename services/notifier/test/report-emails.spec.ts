import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from '../../identity/test/helpers/http';
import { identityDb, resetAll, seedUser } from '../../identity/test/helpers/us8-data';
import { fakeMailer, notifierDb, resetNotifier, testEnv } from './helpers/notifier-data';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/notifier-data.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/notifier-data.js')).notifierDb }));
vi.mock('../../identity/src/config/env', async () => ({ env: (await import('./helpers/notifier-data.js')).testEnv }));
vi.mock('../../identity/src/db/prisma', async () => ({ prisma: (await import('../../identity/test/helpers/us8-data.js')).identityDb }));
vi.mock('../../community/src/config/env', async () => ({ env: (await import('./helpers/notifier-data.js')).testEnv }));

import { app as identityApp } from '../../identity/src/app';
import { NotifierClient } from '../../community/src/clients/notifier.client';
import type { Report } from '../../community/src/models/report.model';
import { app as notifierApp } from '../src/app';
import { smtpOptions } from '../src/mailer';
import { MAX_ATTEMPTS } from '../src/models/email.model';
import { processEvents, sendEmails } from '../src/worker';

const MINUTE = 60_000;

describe('E-mails about reports (community -> notifier -> identity -> SMTP)', () => {
  let identity: Awaited<ReturnType<typeof serve>>;
  let notifier: Awaited<ReturnType<typeof serve>>;
  let authorId: string;
  let ownerId: string;
  let adminId: string;

  beforeAll(async () => {
    [identity, notifier] = await Promise.all([serve(identityApp), serve(notifierApp)]);
    testEnv.identityUrl = identity.url;
    testEnv.notifierUrl = notifier.url;
  });
  afterAll(async () => {
    await Promise.all([identity, notifier].filter(Boolean).map((service) => close(service.server)));
  });

  beforeEach(() => {
    resetAll();
    resetNotifier();
    testEnv.identityUrl = identity.url;
    testEnv.notifierUrl = notifier.url;
    authorId = seedUser('USER', 'ACTIVE');
    ownerId = seedUser('USER', 'ACTIVE');
    adminId = seedUser('ADMIN', 'ACTIVE');
  });

  function emailOf(userId: string): string {
    return String(identityDb.user.rows.find((row) => row.id === userId)?.email);
  }

  function report(overrides: Partial<Report> = {}): Report {
    return {
      id: randomUUID(), assetId: randomUUID(), assetName: 'Low-poly <b>tree</b>', assetOwnerId: ownerId, authorId,
      reason: 'copyright', comment: null, status: 'open', createdAt: new Date(), decidedById: null, decidedAt: null,
      ...overrides,
    } as Report;
  }

  function postEvent(body: unknown, key = testEnv.internalKey) {
    return request(notifier.url, '/internal/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Key': key },
      body: JSON.stringify(body),
    });
  }

  async function deliver(now = new Date()) {
    const { mailer, sent } = fakeMailer();
    await processEvents(now);
    await sendEmails(mailer, now);
    return sent;
  }

  it('NT-01: a new report e-mails its author and every admin, with a link and the spam hint', async () => {
    const created = report();
    await NotifierClient.reportChanged('reportCreated', created);
    const sent = await deliver();

    expect(sent.map((email) => email.to).sort()).toEqual([emailOf(authorId), emailOf(adminId)].sort());
    const toAuthor = sent.find((email) => email.to === emailOf(authorId));
    expect(toAuthor?.subject).toBe('We received your report: Low-poly <b>tree</b>');
    expect(toAuthor?.text).toContain('Copyright infringement');
    expect(toAuthor?.text).toContain('Not spam');
    // The asset name is the user's text: escaped in HTML.
    expect(toAuthor?.html).toContain('Low-poly &lt;b&gt;tree&lt;/b&gt;');
    expect(toAuthor?.html).not.toContain('<b>tree</b>');
    const toAdmin = sent.find((email) => email.to === emailOf(adminId));
    expect(toAdmin?.text).toContain(`https://site.example.test/admin/reports/${created.id}`);
    expect(notifierDb.event.rows).toEqual([expect.objectContaining({ status: 'done', key: `reportCreated:${created.id}` })]);
    expect(notifierDb.email.rows.every((row) => row.status === 'sent')).toBe(true);
  });

  it('NT-02: the same event twice makes the e-mails only once', async () => {
    const created = report();
    await NotifierClient.reportChanged('reportCreated', created);
    await NotifierClient.reportChanged('reportCreated', created);
    expect(await deliver()).toHaveLength(2);
    expect(await deliver()).toHaveLength(0);
    expect(notifierDb.event.rows).toHaveLength(1);
  });

  it('NT-03: an accepted report e-mails the author and the owner with the violation count', async () => {
    await NotifierClient.reportChanged('reportResolved', report({ status: 'resolved' }), { status: 'ACTIVE', confirmedViolations: 2 });
    const sent = await deliver();
    expect(sent.map((email) => email.to).sort()).toEqual([emailOf(authorId), emailOf(ownerId)].sort());
    expect(sent.find((email) => email.to === emailOf(ownerId))?.text).toContain('2 of 5 confirmed violations');
    expect(sent.find((email) => email.to === emailOf(authorId))?.subject).toContain('Your report was accepted');
  });

  it('NT-04: the owner is told when the accepted report suspended the account', async () => {
    await NotifierClient.reportChanged('reportResolved', report({ status: 'resolved' }), { status: 'SUSPENDED', confirmedViolations: 5 });
    const sent = await deliver();
    expect(sent.find((email) => email.to === emailOf(ownerId))?.text).toContain('your account has been suspended');
  });

  it('NT-05: a rejected report e-mails only the author', async () => {
    await NotifierClient.reportChanged('reportRejected', report({ status: 'rejected' }));
    const sent = await deliver();
    expect(sent.map((email) => email.to)).toEqual([emailOf(authorId)]);
    expect(sent[0]?.text).toContain('found no violation');
  });

  it('NT-06: a deleted user gets nothing; an admin who reported gets only the author e-mail', async () => {
    identityDb.user.rows.splice(identityDb.user.rows.findIndex((row) => row.id === authorId), 1);
    const adminAsAuthor = report({ authorId: adminId });
    await NotifierClient.reportChanged('reportCreated', report());
    await NotifierClient.reportChanged('reportCreated', adminAsAuthor);
    const sent = await deliver();
    // First report: author deleted -> only the admin. Second: the admin is the author -> one e-mail, not two.
    expect(sent.map((email) => email.to)).toEqual([emailOf(adminId), emailOf(adminId)]);
    expect(sent[1]?.subject).toContain('We received your report');
  });

  it('NT-07: identity down -> the event waits and is processed on a later round', async () => {
    await NotifierClient.reportChanged('reportRejected', report());
    const now = new Date();
    testEnv.identityUrl = 'http://127.0.0.1:1';
    expect(await deliver(now)).toHaveLength(0);
    expect(notifierDb.event.rows[0]).toMatchObject({ status: 'pending', attempts: 1, lastError: expect.any(String) });
    expect((notifierDb.event.rows[0]?.nextAttemptAt as Date).getTime()).toBe(now.getTime() + MINUTE);

    testEnv.identityUrl = identity.url;
    expect(await deliver(new Date(now.getTime() + 30_000))).toHaveLength(0); // not due yet
    expect(await deliver(new Date(now.getTime() + MINUTE))).toHaveLength(1);
    expect(notifierDb.event.rows[0]).toMatchObject({ status: 'done', lastError: null });
  });

  it('NT-08: a refused e-mail is retried with a growing delay and given up after the last attempt', async () => {
    await NotifierClient.reportChanged('reportRejected', report());
    let now = new Date();
    await processEvents(now);
    const { mailer, sent, failNext } = fakeMailer();

    failNext(1);
    await sendEmails(mailer, now);
    expect(notifierDb.email.rows[0]).toMatchObject({ status: 'pending', attempts: 1 });
    now = notifierDb.email.rows[0]?.nextAttemptAt as Date;
    await sendEmails(mailer, now);
    expect(sent).toHaveLength(1);
    expect(notifierDb.email.rows[0]).toMatchObject({ status: 'sent', attempts: 2, sentAt: now });

    // Another one that never gets through.
    await NotifierClient.reportChanged('reportRejected', report());
    await processEvents(now);
    failNext(100);
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const pending = notifierDb.email.rows.find((row) => row.status === 'pending');
      now = new Date(Math.max(now.getTime(), (pending?.nextAttemptAt as Date).getTime()));
      await sendEmails(mailer, now);
    }
    expect(notifierDb.email.rows[1]).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS, lastError: expect.stringContaining('421') });
    const health = await (await request(notifier.url, '/health')).json();
    expect(health).toEqual({ service: 'notifier', status: 'ok', database: 'ok', mailer: 'log' });
  });

  it('NT-12: two workers at the same time send each e-mail only once', async () => {
    await NotifierClient.reportChanged('reportCreated', report());
    const now = new Date();
    await processEvents(now);
    const first = fakeMailer();
    const second = fakeMailer();
    await Promise.all([sendEmails(first.mailer, now), sendEmails(second.mailer, now)]);
    expect(first.sent.length + second.sent.length).toBe(2);
    expect(notifierDb.email.rows.every((row) => row.status === 'sent')).toBe(true);
  });

  it('NT-13: SMTP_URL becomes nodemailer options with short timeouts and the decoded password', () => {
    expect(smtpOptions('smtps://AKIA123:a%2Bb%2Fc%3D@email-smtp.eu-central-1.amazonaws.com:465')).toMatchObject({
      host: 'email-smtp.eu-central-1.amazonaws.com', port: 465, secure: true,
      auth: { user: 'AKIA123', pass: 'a+b/c=' }, connectionTimeout: 10_000, socketTimeout: 30_000,
    });
    expect(smtpOptions('smtp://mail.example.test')).toMatchObject({ port: 587, secure: false, auth: undefined });
    expect(() => smtpOptions('http://mail.example.test')).toThrow('smtp://');
  });

  it('NT-09: notifier refuses a bad event and calls without the internal key', async () => {
    const valid = { type: 'reportRejected', report: { id: randomUUID(), assetId: null, assetName: 'X', reason: 'spam', authorId, assetOwnerId: ownerId } };
    expect((await postEvent(valid, 'wrong')).status).toBe(401);
    expect((await postEvent({ ...valid, type: 'reportDeleted' })).status).toBe(400);
    expect((await postEvent({ ...valid, report: { ...valid.report, authorId: 'nope' } })).status).toBe(400);
    expect((await postEvent({ ...valid, type: 'reportResolved' })).status).toBe(400); // assetOwner missing
    const accepted = await postEvent(valid);
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual({ queued: true });
    expect(await (await postEvent(valid)).json()).toEqual({ queued: false });
  });

  it('NT-10: community never fails because of notifier (down, or e-mails off)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    testEnv.notifierUrl = 'http://127.0.0.1:1';
    await expect(NotifierClient.reportChanged('reportCreated', report())).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    testEnv.notifierUrl = '';
    await expect(NotifierClient.reportChanged('reportCreated', report())).resolves.toBeUndefined();
    expect(notifierDb.event.rows).toHaveLength(0);
  });

  it('NT-11: identity /internal/contacts gives addresses by ids or all admins, only with the key', async () => {
    const get = (query: string, key = testEnv.internalKey) =>
      request(identity.url, `/internal/contacts${query}`, { headers: { 'X-Internal-Key': key } });

    const byIds = await (await get(`?ids=${authorId},${randomUUID()}`)).json();
    expect(byIds).toEqual({ itemList: [{ id: authorId, username: expect.any(String), email: emailOf(authorId) }] });
    const admins = (await (await get('?role=ADMIN')).json()) as { itemList: { id: string }[] };
    expect(admins.itemList.map((user) => user.id)).toEqual([adminId]);
    expect((await get('?role=USER')).status).toBe(400);
    expect((await get('?ids=nope')).status).toBe(400);
    expect((await get('')).status).toBe(400);
    expect((await get('?role=ADMIN', 'wrong')).status).toBe(401);
  });
});
