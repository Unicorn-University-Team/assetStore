import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { close, request, serve } from './helpers/http';
import { testEnv as fixturesEnv } from './helpers/fixtures';

// An in-memory identity database with just what registration, login and verification use.
const store = vi.hoisted(() => {
  type Row = Record<string, any>;
  const users: Row[] = [];
  const tokens: Row[] = [];
  let next = 0;
  const id = () => `20000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
  const find = (where: Row) => users.find((user) => (where.id ? user.id === where.id : user.email === where.email)) ?? null;
  const db = {
    user: {
      findFirst: async ({ where }: Row) =>
        users.find((user) => user.username.toLowerCase() === where.username.equals.toLowerCase()) ?? null,
      findUnique: async ({ where }: Row) => find(where),
      create: async ({ data }: Row) => {
        const user = { emailVerifiedAt: null, role: 'USER', status: 'ACTIVE', ...data, id: id() };
        users.push(user);
        return user;
      },
      update: async ({ where, data }: Row) => Object.assign(find(where)!, data),
    },
    emailToken: {
      findFirst: async ({ where }: Row) => tokens.find((token) => token.userId === where.userId) ?? null,
      findUnique: async ({ where }: Row) => tokens.find((token) => token.tokenHash === where.tokenHash) ?? null,
      create: async ({ data }: Row) => {
        const token = { ...data, id: id(), createdAt: new Date() };
        tokens.push(token);
        return token;
      },
      deleteMany: async ({ where }: Row) => {
        const before = tokens.length;
        for (let i = tokens.length - 1; i >= 0; i--) {
          if (tokens[i]!.id === where.id || tokens[i]!.userId === where.userId) tokens.splice(i, 1);
        }
        return { count: before - tokens.length };
      },
    },
    session: { create: async ({ data }: Row) => ({ ...data, id: id() }) },
    $transaction: async (work: unknown): Promise<unknown> =>
      typeof work === 'function' ? work(db) : Promise.all(work as Promise<unknown>[]),
  };
  return { db, users, tokens };
});

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/fixtures.js')).testEnv }));
vi.mock('../src/db/prisma', () => ({ prisma: store.db }));

import { app } from '../src/app';

const testEnv = fixturesEnv as typeof fixturesEnv & { mailerUrl: string; mailerApiKey: string };
const password = 'verification-test-password';

describe('E-mail verification', () => {
  let identity: Awaited<ReturnType<typeof serve>>;
  let mailer: Awaited<ReturnType<typeof serve>>;
  const events: Record<string, any>[] = [];

  beforeAll(async () => {
    const fake = express();
    fake.use(express.json());
    fake.post('/v1/events', (req, res) => {
      events.push(req.body);
      res.status(202).json({ queued: true });
    });
    [identity, mailer] = await Promise.all([serve(app), serve(fake)]);
  });
  afterAll(() => Promise.all([close(identity.server), close(mailer.server)]));
  beforeEach(() => {
    store.users.length = 0;
    store.tokens.length = 0;
    events.length = 0;
    testEnv.mailerUrl = mailer.url;
    testEnv.mailerApiKey = 'mailer-test-key';
  });

  const post = (path: string, body: unknown) => request(identity.url, `/api/auth/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const register = () => post('register', { username: 'new-user', email: 'New@Mail.cz', password });
  const login = (secret = password) => post('login', { email: 'new@mail.cz', password: secret });
  const sent = (count: number) => vi.waitFor(() => expect(events).toHaveLength(count));

  it('EV-01: a registration creates an unverified account and sends one link; only its hash is stored', async () => {
    const response = await register();
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ verificationRequired: true });
    await sent(1);
    expect(events[0]).toMatchObject({ type: 'emailVerification', recipients: [{ email: 'new@mail.cz' }] });
    expect(JSON.stringify(store.tokens)).not.toContain(events[0]!.verification.token);
  });

  it('EV-02: an unverified account cannot log in; a wrong password does not reveal that', async () => {
    await register();
    const refused = await login();
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'emailNotVerified' });
    expect((await login('wrong-password')).status).toBe(401);
  });

  it('EV-03: the token verifies once, then the user logs in and gets the welcome e-mail', async () => {
    await register();
    await sent(1);
    const token = events[0]!.verification.token;
    expect((await post('verify-email', { token })).status).toBe(200);
    expect((await post('verify-email', { token })).status).toBe(400);
    await sent(2);
    expect(events[1]).toMatchObject({ type: 'userRegistered' });
    expect((await login()).status).toBe(200);
  });

  it('EV-03: an expired or made-up token is refused', async () => {
    await register();
    await sent(1);
    store.tokens[0]!.expiresAt = new Date(Date.now() - 1);
    expect((await post('verify-email', { token: events[0]!.verification.token })).status).toBe(400);
    expect((await post('verify-email', { token: 'nonsense' })).status).toBe(400);
    expect((await post('verify-email', {})).status).toBe(400);
  });

  it('EV-04: resend answers 202 for anybody and sends at most once a minute', async () => {
    await register();
    await sent(1);
    expect((await post('resend-verification', { email: 'nobody@mail.cz' })).status).toBe(202);
    expect((await post('resend-verification', { email: 'new@mail.cz' })).status).toBe(202);
    expect(events).toHaveLength(1);
    store.tokens[0]!.createdAt = new Date(Date.now() - 61_000);
    expect((await post('resend-verification', { email: 'new@mail.cz' })).status).toBe(202);
    await sent(2);
    expect(store.tokens).toHaveLength(1);
    expect((await post('verify-email', { token: events[0]!.verification.token })).status).toBe(400);
  });

  it('EV-05: without the mailer the account needs no verification', async () => {
    testEnv.mailerApiKey = '';
    expect(await (await register()).json()).toMatchObject({ verificationRequired: false });
    expect(store.tokens).toHaveLength(0);
    expect((await login()).status).toBe(200);
  });
});
