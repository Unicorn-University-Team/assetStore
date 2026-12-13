import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from '../../identity/test/helpers/http';
import { cookie, token } from '../../identity/test/helpers/fixtures';
import { fakeMailer } from '../../mailer/test/helpers/db';
import {
  catalogDb, communityDb, identityDb, mailerDb, testEnv, databaseUrl,
  provision, clean, dispose, contentSnapshot, snapshot, seedFixture, failAuditWrites,
} from './helpers/us7-data';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/us7-data.js')).testEnv }));
vi.mock('../../identity/src/config/env', async () => ({ env: (await import('./helpers/us7-data.js')).testEnv }));
vi.mock('../../catalog/src/config/env', async () => ({ env: (await import('./helpers/us7-data.js')).testEnv }));
vi.mock('../../mailer/src/config/env', async () => ({ env: (await import('./helpers/us7-data.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/us7-data.js')).communityDb }));
vi.mock('../../identity/src/db/prisma', async () => ({ prisma: (await import('./helpers/us7-data.js')).identityDb }));
vi.mock('../../catalog/src/db/prisma', async () => ({ prisma: (await import('./helpers/us7-data.js')).catalogDb }));
vi.mock('../../mailer/src/db/prisma', async () => ({ prisma: (await import('./helpers/us7-data.js')).mailerDb }));
vi.mock('../../catalog/src/storage/file-storage', () => ({
  FileStorage: { remove: vi.fn(async () => { throw new Error('Unexpected file deletion in US-7'); }) },
}));

import { MailerClient } from '../src/clients/mailer.client';
import { IdentityClient } from '../src/clients/identity.client';
import { UserModel } from '../../identity/src/models/user.model';
import { AssetModel } from '../../catalog/src/models/asset.model';
import { FileStorage } from '../../catalog/src/storage/file-storage';
import { sendEmails } from '../../mailer/src/worker';

describe.skipIf(!databaseUrl)('US-7 decision e-mail integration (requires US7_TEST_DATABASE_URL or CI database)', () => {
  const services: Awaited<ReturnType<typeof serve>>[] = [];
  let communityUrl: string;
  let catalogUrl: string;
  let fixture: Awaited<ReturnType<typeof seedFixture>>;
  let adminCookie: string;
  let delivery: ReturnType<typeof fakeMailer>;

  beforeAll(async () => {
    await provision();
    const apps = await Promise.all([
      import('../../identity/src/app.js'), import('../../catalog/src/app.js'),
      import('../src/app.js'), import('../../mailer/src/app.js'),
    ]);
    for (const { app } of apps) services.push(await serve(app));
    testEnv.identityUrl = services[0]!.url;
    catalogUrl = testEnv.catalogUrl = services[1]!.url;
    communityUrl = testEnv.communityUrl = services[2]!.url;
    testEnv.mailerUrl = services[3]!.url;
  });
  afterAll(async () => {
    try { await Promise.all(services.map(({ server }) => close(server))); }
    finally { await dispose(); }
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    await clean();
    fixture = await seedFixture();
    adminCookie = cookie(await token({ sub: fixture.admin.id, role: 'ADMIN' }));
    delivery = fakeMailer();
    // Call-through spies: notification generation and account/content operations are never stubbed.
    vi.spyOn(MailerClient, 'reportChanged');
    vi.spyOn(IdentityClient, 'addViolation');
    vi.spyOn(UserModel, 'delete');
    vi.spyOn(AssetModel, 'remove');
  });
  afterEach(async () => {
    // Await every real fire-and-forget notification before clearing its database or closing servers.
    await finishNotifications();
    await clean();
  });

  async function finishNotifications() {
    await Promise.all(vi.mocked(MailerClient.reportChanged).mock.results.map((result) => result.value));
  }

  function deny(id = fixture.report.id, sessionCookie = adminCookie) {
    return request(communityUrl, `/api/reports/${id}/deny`, {
      method: 'POST', headers: sessionCookie ? { Cookie: sessionCookie } : {},
    });
  }

  function get(path: string) {
    return request(communityUrl, path, { headers: { Cookie: adminCookie } });
  }

  function expectNoDestructiveOperation() {
    expect(IdentityClient.addViolation).not.toHaveBeenCalled();
    expect(UserModel.delete).not.toHaveBeenCalled();
    expect(AssetModel.remove).not.toHaveBeenCalled();
    expect(FileStorage.remove).not.toHaveBeenCalled();
  }

  it('TC-US7-EMAIL-01–05: denying an open report delivers the correct decision to author and owner without changing content or violations', async () => {
    const before = await contentSnapshot();
    const visibleBefore = await request(catalogUrl, `/api/assets/${fixture.asset.id}`);
    expect(visibleBefore.status).toBe(200);
    const publicAsset = await visibleBefore.json();
    expect(publicAsset).toMatchObject({
      id: fixture.asset.id, ownerId: fixture.owner.id, tagList: ['nature', 'us7-tree'],
      downloadCount: 7, reviewCount: 2, averageRating: 4,
    });
    const openBefore = await get('/api/reports?status=open');
    expect(openBefore.status).toBe(200);
    expect(await openBefore.json()).toMatchObject({ itemList: [{ id: fixture.report.id, status: 'open' }] });

    const response = await deny();
    await finishNotifications();
    await sendEmails(delivery.mailer);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: fixture.report.id, status: 'rejected', decidedById: fixture.admin.id });
    const rejected = await communityDb.report.findUniqueOrThrow({ where: { id: fixture.report.id } });
    expect(rejected).toEqual({ ...fixture.report, status: 'rejected', decidedById: fixture.admin.id, decidedAt: expect.any(Date) });
    expect(await communityDb.auditLog.findMany()).toEqual([expect.objectContaining({
      action: 'reportRejected', objectType: 'report', objectId: fixture.report.id, actorId: fixture.admin.id,
    })]);
    const openAfter = await get('/api/reports?status=open');
    expect(openAfter.status).toBe(200);
    expect(await openAfter.json()).toMatchObject({ itemList: [], pageInfo: { total: 0 } });
    const rejectedList = await get('/api/reports?status=rejected');
    expect(rejectedList.status).toBe(200);
    expect(await rejectedList.json()).toMatchObject({ itemList: [{ id: fixture.report.id, status: 'rejected' }], pageInfo: { total: 1 } });
    const detail = await get(`/api/reports/${fixture.report.id}`);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ id: fixture.report.id, status: 'rejected', assetExists: true, assetOwnerStatus: 'ACTIVE' });

    expect(delivery.sent.map((email) => email.to).sort()).toEqual([fixture.author.email, fixture.owner.email].sort());
    const authorEmail = delivery.sent.find((email) => email.to === fixture.author.email)!;
    expect(authorEmail.text).toContain(`Hi ${fixture.author.username},`);
    expect(authorEmail.text).toMatch(/reviewed your report.*found no violation, so the asset stays/s);
    const ownerEmail = delivery.sent.find((email) => email.to === fixture.owner.email)!;
    expect(ownerEmail.text).toContain(`Hi ${fixture.owner.username},`);
    expect(ownerEmail.text).toContain('rejected it');
    expect(ownerEmail.text).toContain('Your asset remains available');
    for (const email of delivery.sent) {
      expect(email.subject).toContain(fixture.asset.name);
      expect(email.text).toContain(fixture.asset.name);
      expect(email.text).toContain('Copyright infringement');
      expect(email.text).toContain(`${testEnv.siteUrl}/assets/${fixture.asset.id}`);
      expect(email.html).toContain('US-7 &lt;tree&gt; &amp; leaves');
      expect(email.html).not.toContain('<tree>');
      expect(`${email.subject} ${email.text}`).not.toMatch(/confirmed the violation|\d+ (?:of 5 )?confirmed violations|(?:account|asset) (?:has been |was |is )(?:suspended|deleted)/i);
    }
    const events = await mailerDb.event.findMany();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'reportRejected', key: `reportRejected:${fixture.report.id}`, payload: {
      report: { id: fixture.report.id, assetId: fixture.asset.id, assetName: fixture.asset.name },
      recipients: [
        { userId: fixture.author.id, email: fixture.author.email, role: 'author' },
        { userId: fixture.owner.id, email: fixture.owner.email, role: 'owner' },
      ],
    } });
    expect(await mailerDb.email.findMany()).toEqual(expect.arrayContaining([
      expect.objectContaining({ userId: fixture.author.id, toAddress: fixture.author.email, status: 'sent', attempts: 1 }),
      expect.objectContaining({ userId: fixture.owner.id, toAddress: fixture.owner.email, status: 'sent', attempts: 1 }),
    ]));
    expect(await mailerDb.email.count()).toBe(2);

    expect(await contentSnapshot()).toEqual(before);
    expect(await identityDb.user.findUnique({ where: { id: fixture.owner.id } })).toEqual(fixture.owner);
    expect(fixture.owner).toMatchObject({ status: 'ACTIVE', role: 'USER', confirmedViolations: 4, suspendedAt: null });
    expect(await identityDb.violation.count({ where: { userId: fixture.owner.id } })).toBe(4);
    const visibleAfter = await request(catalogUrl, `/api/assets/${fixture.asset.id}`);
    expect(visibleAfter.status).toBe(200);
    expect(await visibleAfter.json()).toEqual(publicAsset);
    expect(await catalogDb.asset.findUnique({ where: { id: fixture.asset.id } })).toEqual(fixture.asset);
    expectNoDestructiveOperation();
  });

  it.each(['unknown report', 'invalid id', 'resolved report', 'rejected report', 'guest', 'regular user'] as const)(
    'TC-US7-EMAIL-06: %s cannot reject a report or generate a decision e-mail', async (scenario) => {
      const { report, admin, author } = fixture;
      if (scenario === 'resolved report' || scenario === 'rejected report') {
        await communityDb.report.update({ where: { id: report.id }, data: {
          status: scenario === 'resolved report' ? 'resolved' : 'rejected', decidedById: admin.id, decidedAt: new Date(),
        } });
      }
      const id = scenario === 'unknown report' ? randomUUID() : scenario === 'invalid id' ? 'not-a-uuid' : report.id;
      const sessionCookie = scenario === 'guest' ? '' : scenario === 'regular user'
        ? cookie(await token({ sub: author.id, role: 'USER' })) : adminCookie;
      const before = await snapshot();

      const response = await deny(id, sessionCookie);
      await finishNotifications();
      await sendEmails(delivery.mailer);

      const expectedStatus = scenario === 'guest' ? 401 : scenario === 'regular user' ? 403
        : scenario.endsWith('report') && scenario !== 'unknown report' ? 409 : 404;
      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toEqual({ error: expectedStatus === 401 ? 'Authentication required.'
        : expectedStatus === 403 ? 'Forbidden' : expectedStatus === 404 ? 'Report not found'
          : `The report is already ${scenario === 'resolved report' ? 'resolved' : 'rejected'}` });
      expect(MailerClient.reportChanged).not.toHaveBeenCalled();
      expect(delivery.sent).toEqual([]);
      expect(await snapshot()).toEqual(before);
      expectNoDestructiveOperation();
    },
  );

  it('TC-US7-EMAIL-07: repeating a completed rejection adds neither decision e-mails nor audit entries', async () => {
    expect((await deny()).status).toBe(200);
    await finishNotifications();
    await sendEmails(delivery.mailer);
    expect(delivery.sent.map(({ to }) => to).sort()).toEqual([fixture.author.email, fixture.owner.email].sort());
    const before = await snapshot();
    const sentBefore = structuredClone(delivery.sent);

    const response = await deny();
    await finishNotifications();
    await sendEmails(delivery.mailer);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'The report is already rejected' });
    expect(MailerClient.reportChanged).toHaveBeenCalledTimes(1);
    expect(await snapshot()).toEqual(before);
    expect(delivery.sent).toEqual(sentBefore);
    expectNoDestructiveOperation();
  });

  it('TC-US7-EMAIL-08: an audit database error rolls back rejection and generates no notification', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const before = await snapshot();
    const restore = await failAuditWrites();
    try {
      const response = await deny();
      await finishNotifications();
      await sendEmails(delivery.mailer);

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'Writing to the audit log failed.' });
      expect(await snapshot()).toEqual(before);
      expect(MailerClient.reportChanged).not.toHaveBeenCalled();
      expect(delivery.sent).toEqual([]);
      expectNoDestructiveOperation();
    } finally { await restore(); }
  });

  it('SMTP failure: the decision stays rejected and the documented queue retry delivers only the failed letter', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const before = await contentSnapshot();
    expect((await deny()).status).toBe(200);
    await finishNotifications();
    const decision = await communityDb.report.findUniqueOrThrow({ where: { id: fixture.report.id } });
    const now = new Date();
    delivery.failNext();

    await sendEmails(delivery.mailer, now);

    expect(error).toHaveBeenCalledTimes(1);
    const pending = await mailerDb.email.findMany({ where: { status: 'pending' } });
    expect(pending).toEqual([expect.objectContaining({ attempts: 1, lastError: expect.stringContaining('421') })]);
    expect(pending[0]!.nextAttemptAt.getTime()).toBe(now.getTime() + 60_000);
    expect(delivery.sent).toHaveLength(1);
    const deliveredOnce = delivery.sent[0]!.to;
    await sendEmails(delivery.mailer, new Date(now.getTime() + 59_999));
    expect(delivery.sent).toHaveLength(1);

    await sendEmails(delivery.mailer, pending[0]!.nextAttemptAt);

    expect(delivery.sent.map(({ to }) => to).sort()).toEqual([fixture.author.email, fixture.owner.email].sort());
    expect(delivery.sent.filter(({ to }) => to === deliveredOnce)).toHaveLength(1);
    expect(await mailerDb.email.count({ where: { status: 'sent' } })).toBe(2);
    expect(await communityDb.report.findUnique({ where: { id: fixture.report.id } })).toEqual(decision);
    expect(decision.status).toBe('rejected');
    expect(await communityDb.auditLog.count({ where: { action: 'reportRejected', objectId: fixture.report.id } })).toBe(1);
    expect(await contentSnapshot()).toEqual(before);
    expectNoDestructiveOperation();
  });
});
