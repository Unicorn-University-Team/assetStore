import { generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { close, request, serve } from './helpers/http';
import { testEnv as fixturesEnv } from './helpers/fixtures';

const store = vi.hoisted(() => {
  type Row = Record<string, any>;
  const users: Row[] = [];
  const sessions: Row[] = [];
  let next = 0;
  const id = () => `30000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
  const find = (where: Row) =>
    users.find((user) => Object.entries(where).every(([key, value]) => user[key] === value)) ?? null;
  const db = {
    user: {
      findFirst: async ({ where }: Row) =>
        users.find((user) => user.username.toLowerCase() === where.username.equals.toLowerCase()) ?? null,
      findUnique: async ({ where }: Row) => find(where),
      create: async ({ data }: Row) => {
        const user = { passwordHash: null, role: 'USER', status: 'ACTIVE', ...data, id: id() };
        users.push(user);
        return user;
      },
      update: async ({ where, data }: Row) => Object.assign(find(where)!, data),
    },
    session: {
      create: async ({ data }: Row) => {
        const session = { revokedAt: null, ...data, id: id() };
        sessions.push(session);
        return session;
      },
      updateMany: async ({ where, data }: Row) => {
        for (const session of sessions) if (session.userId === where.userId) Object.assign(session, data);
        return { count: 0 };
      },
    },
    emailToken: { deleteMany: async () => ({ count: 0 }) },
    $transaction: async (work: (tx: unknown) => unknown) => work(db),
  };
  return { db, users, sessions };
});

const google = generateKeyPairSync('rsa', { modulusLength: 2048 });

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/fixtures.js')).testEnv }));
vi.mock('../src/db/prisma', () => ({ prisma: store.db }));
vi.mock('../src/auth/googleKeys', () => ({ googleKeys: { get: async () => google.publicKey } }));

import { app } from '../src/app';

const testEnv = fixturesEnv as typeof fixturesEnv & { googleClientId: string; mailerUrl: string };

function credential(claims: Record<string, unknown> = {}, audience = 'our-client', expires = '5m') {
  return new SignJWT({ email: 'Jan@Gmail.com', email_verified: true, name: 'Jan Novák', ...claims })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://accounts.google.com')
    .setSubject(typeof claims.sub === 'string' ? claims.sub : 'google-1')
    .setAudience(audience)
    .setExpirationTime(expires)
    .sign(google.privateKey);
}

describe('Sign in with Google', () => {
  let identity: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => { identity = await serve(app); });
  afterAll(() => close(identity.server));
  beforeEach(() => {
    store.users.length = 0;
    store.sessions.length = 0;
    testEnv.googleClientId = 'our-client';
    testEnv.mailerUrl = '';
  });

  const post = async (token: string) => request(identity.url, '/api/auth/google', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: token }),
  });
  const existing = (extra: Record<string, unknown> = {}) => store.users.push({
    id: 'existing', username: 'jan', email: 'jan@gmail.com', passwordHash: 'hash', googleSub: null,
    emailVerifiedAt: null, role: 'USER', status: 'ACTIVE', ...extra,
  });

  it('GA-01: a new Google user gets an account without a password and a session', async () => {
    const response = await post(await credential());
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('refresh_token=');
    expect(store.users).toMatchObject([{ username: 'Jan Novák', email: 'jan@gmail.com', googleSub: 'google-1' }]);
    expect(store.users[0]!.passwordHash).toBeNull();
  });

  it('GA-02: the next login uses the same account', async () => {
    await post(await credential());
    expect((await post(await credential())).status).toBe(200);
    expect(store.users).toHaveLength(1);
    expect(store.sessions).toHaveLength(2);
  });

  it('GA-03: a foreign, expired, unverified or made-up token is refused', async () => {
    const tokens = [
      await credential({}, 'another-client'),
      await credential({}, 'our-client', '-1m'),
      await credential({ email_verified: false }),
      'not-a-token',
    ];
    for (const token of tokens) expect((await post(token)).status).toBe(401);
    expect(store.users).toHaveLength(0);
  });

  it('GA-04: linking to a never verified account drops its password and sessions', async () => {
    existing();
    store.sessions.push({ userId: 'existing', revokedAt: null });
    expect((await post(await credential())).status).toBe(200);
    expect(store.users).toMatchObject([{ id: 'existing', googleSub: 'google-1', passwordHash: null }]);
    expect(store.sessions[0]!.revokedAt).toBeInstanceOf(Date);
  });

  it('GA-04: a verified account keeps its password', async () => {
    existing({ emailVerifiedAt: new Date() });
    await post(await credential());
    expect(store.users[0]).toMatchObject({ googleSub: 'google-1', passwordHash: 'hash' });
  });

  it('GA-05: a suspended account and an account of another Google user are refused', async () => {
    existing({ status: 'SUSPENDED' });
    expect((await post(await credential())).status).toBe(403);
    expect(store.sessions).toHaveLength(0);
    expect((await post(await credential({ sub: 'google-2' }))).status).toBe(409);
  });

  it('a taken name gets a number; a password login of a Google account is refused', async () => {
    existing({ username: 'Jan Novák', email: 'other@mail.cz' });
    await post(await credential());
    expect(store.users[1]!.username).toMatch(/^Jan Novák-\d{4}$/);
    const login = await request(identity.url, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'jan@gmail.com', password: 'whatever-long' }),
    });
    expect(login.status).toBe(401);
  });

  it('without GOOGLE_CLIENT_ID the sign-in is off', async () => {
    testEnv.googleClientId = '';
    expect(await (await request(identity.url, '/api/auth/config')).json()).toEqual({ googleClientId: '' });
    expect((await post('anything')).status).toBe(503);
  });
});
