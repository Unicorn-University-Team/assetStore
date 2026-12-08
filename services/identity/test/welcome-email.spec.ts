import * as argon2 from 'argon2';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mailerTries } from '@assetstore/shared';
import { close, request, serve } from './helpers/http';
import { ids, password, resetData, testEnv as fixturesEnv } from './helpers/fixtures';

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/fixtures.js')).testEnv }));
vi.mock('../src/db/prisma', async () => ({ prisma: (await import('./helpers/fixtures.js')).identityDb }));

import { app } from '../src/app';

// The mailer (separate repo, assetStore-mailer) is a fake that records what identity sends it.
const testEnv = fixturesEnv as typeof fixturesEnv & { mailerUrl: string; mailerApiKey: string };
type Received = { authorization: string | undefined; body: Record<string, unknown> };

describe('Welcome e-mail: identity register -> mailer', () => {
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
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  };

  it('TC-WELCOME-01: a registration sends one userRegistered event with the new user only', async () => {
    const response = await register('welcome-user', 'Welcome@Mail.cz');
    expect(response.status).toBe(201);
    await until(() => received.length > 0);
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

  it('TC-WELCOME-03: a broken mailer does not break the registration; 5xx is tried again, 4xx is not', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answer = 503;
    expect((await register('welcome-retry', 'retry@mail.cz')).status).toBe(201);
    await until(() => errors.mock.calls.length > 0);
    expect(received).toHaveLength(3);
    expect(String(errors.mock.calls[0]?.[0])).toContain(`userRegistered of user ${ids.registered}`);
    expect(JSON.stringify(errors.mock.calls)).not.toContain('retry@mail.cz');

    resetData(passwordHash);
    received.length = 0;
    errors.mockClear();
    answer = 401;
    expect((await register('welcome-key', 'key@mail.cz')).status).toBe(201);
    await until(() => errors.mock.calls.length > 0);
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
