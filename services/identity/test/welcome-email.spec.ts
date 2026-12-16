import * as argon2 from 'argon2';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mailerTries } from '@assetstore/shared';
import { close, request, serve } from './helpers/http';
import { ids, password, resetData, testEnv as fixturesEnv } from './helpers/fixtures';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/fixtures.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/fixtures.js')).identityDb }));

import { app } from '../src/app';
import { MailerClient } from '../src/clients/mailer.client';

// The mailer (separate repo, assetStore-mailer) is a fake that records what identity sends it.
const testEnv = fixturesEnv as typeof fixturesEnv & { mailerUrl: string; mailerApiKey: string };
type Received = { authorization: string | undefined; body: Record<string, unknown> };

// When it is sent is covered by email-verification.spec.ts (after the address is verified).
describe('Welcome e-mail: identity -> mailer', () => {
  let identity: Awaited<ReturnType<typeof serve>>;
  let mailer: Awaited<ReturnType<typeof serve>>;
  const received: Received[] = [];
  let answer = 202;
  let passwordHash: string;
  const savedDelays = [...mailerTries.delaysMs];

  beforeAll(async () => {
    passwordHash = await argon2.hash(password);
    const fake = express();
    fake.use(express.json());
    fake.post('/v1/events', (req, res) => {
      received.push({ authorization: req.get('authorization'), body: req.body as Record<string, unknown> });
      res.status(answer).json({ queued: true });
    });
    [identity, mailer] = await Promise.all([serve(app), serve(fake)]);
    mailerTries.delaysMs = [0, 1, 1];
  });
  afterAll(async () => {
    mailerTries.delaysMs = savedDelays;
    await Promise.all([identity, mailer].filter(Boolean).map((service) => close(service.server)));
  });
  beforeEach(() => {
    resetData(passwordHash);
    received.length = 0;
    answer = 202;
    testEnv.mailerUrl = mailer.url;
    testEnv.mailerApiKey = 'mailer-test-key';
  });

  const register = (username: string, email: string) => request(identity.url, '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password }),
  });

  const welcome = (username: string, email: string) =>
    MailerClient.welcome({ id: ids.registered, username, email });

  it('TC-WELCOME-01: one userRegistered event with the new user only', async () => {
    await welcome('welcome-user', 'welcome@mail.cz');
    expect(received).toEqual([{
      authorization: 'Bearer mailer-test-key',
      body: {
        type: 'userRegistered',
        user: { id: ids.registered },
        recipients: [{ userId: ids.registered, email: 'welcome@mail.cz', username: 'welcome-user', role: 'user' }],
      },
    }]);
  });

  it('TC-WELCOME-02: a refused registration sends nothing', async () => {
    expect((await register('auth3-user', 'other@mail.cz')).status).toBe(409);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(received).toEqual([]);
  });

  it('TC-WELCOME-03: a broken mailer never throws; 5xx is tried again, 4xx is not', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answer = 503;
    await welcome('welcome-retry', 'retry@mail.cz');
    expect(received).toHaveLength(3);
    expect(String(errors.mock.calls[0]?.[0])).toContain(`userRegistered of user ${ids.registered}`);
    expect(JSON.stringify(errors.mock.calls)).not.toContain('retry@mail.cz');

    received.length = 0;
    answer = 401;
    await welcome('welcome-key', 'key@mail.cz');
    expect(received).toHaveLength(1);
    errors.mockRestore();
  });

  it('TC-WELCOME-04: without MAILER_URL or MAILER_API_KEY nothing is sent', async () => {
    testEnv.mailerApiKey = '';
    expect((await register('welcome-off', 'off@mail.cz')).status).toBe(201);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(received).toEqual([]);
  });
});
