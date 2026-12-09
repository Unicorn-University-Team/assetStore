import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditLogItem } from '@assetstore/shared';
import { close, request, serve } from './helpers/http';
import { cookie, ids, token } from './helpers/fixtures';

// The admin reads the audit log of all services through identity (README, Audit log). The databases and the calls
// to catalog and community are replaced; the Express app, authentication and the merge are the real ones.
const state = vi.hoisted(() => ({
  own: [] as AuditLogItem[],
  catalog: [] as AuditLogItem[],
  community: [] as AuditLogItem[],
  names: new Map<string, string>(),
  queries: [] as Array<Record<string, unknown>>,
  catalogDown: false,
}));

vi.mock('../src/config/env', async () => ({ env: (await import('./helpers/fixtures.js')).testEnv }));
vi.mock('../src/models/audit-log.model', () => ({
  AuditLogModel: { list: vi.fn(async (query: Record<string, unknown>) => { state.queries.push(query); return state.own; }) },
}));
vi.mock('../src/clients/audit.client', async () => {
  const { HttpError } = await import('@assetstore/shared');
  return {
    AuditClient: {
      fromOtherServices: vi.fn(async () => {
        if (state.catalogDown) throw new HttpError(503, 'A required service is unavailable, try again later');
        return [state.catalog, state.community];
      }),
    },
  };
});
vi.mock('../src/models/user.model', () => ({
  UserModel: {
    findUsernames: vi.fn(async (userIds: string[]) =>
      userIds.flatMap((id) => (state.names.has(id) ? [{ id, username: state.names.get(id)!, status: 'ACTIVE' }] : []))),
  },
}));

import { app } from '../src/app';

const A = '20000000-0000-4000-8000-00000000000a';
const B = '20000000-0000-4000-8000-00000000000b';
const C = '20000000-0000-4000-8000-00000000000c';
const OBJECT = '30000000-0000-4000-8000-000000000001';

function item(id: string, service: AuditLogItem['service'], createdAt: string, actorId: string | null = ids.ADMIN): AuditLogItem {
  return { id, service, action: 'x', objectType: 'asset', objectId: OBJECT, actorId, changes: null, createdAt };
}

describe('Audit log: the admin reads it (GET /api/audit-log)', () => {
  let server: Awaited<ReturnType<typeof serve>>;
  let admin: string;
  let user: string;

  beforeAll(async () => {
    server = await serve(app);
    admin = cookie(await token({ sub: ids.ADMIN, role: 'ADMIN' }));
    user = cookie(await token({ sub: ids.USER, role: 'USER' }));
  });
  afterAll(async () => { if (server) await close(server.server); });
  beforeEach(() => {
    state.own = []; state.catalog = []; state.community = []; state.queries = [];
    state.names = new Map([[ids.ADMIN, 'admin-name']]);
    state.catalogDown = false;
  });

  const get = (path: string, cookieHeader?: string) =>
    request(server.url, `/api/audit-log${path}`, { headers: cookieHeader ? { Cookie: cookieHeader } : {} });

  it('guest gets 401 and a normal user 403', async () => {
    expect((await get('')).status).toBe(401);
    expect((await get('', user)).status).toBe(403);
  });

  it('merges all services, newest first, and adds the actor name', async () => {
    state.own = [item(C, 'identity', '2026-12-03T10:00:00.000Z')];
    state.catalog = [item(A, 'catalog', '2026-12-01T10:00:00.000Z', null)];
    state.community = [item(B, 'community', '2026-12-02T10:00:00.000Z')];
    const response = await get('', admin);
    expect(response.status).toBe(200);
    const body = await response.json() as { itemList: Array<Record<string, unknown>>; pageInfo: unknown };
    expect(body.itemList.map((entry) => entry.service)).toEqual(['identity', 'community', 'catalog']);
    expect(body.itemList.map((entry) => entry.actorName)).toEqual(['admin-name', 'admin-name', null]);
    expect(body.pageInfo).toEqual({ limit: 50, nextCursor: null });
  });

  it('actorName is null when the account no longer exists', async () => {
    state.names.clear();
    state.own = [item(C, 'identity', '2026-12-03T10:00:00.000Z')];
    const body = await (await get('', admin)).json() as { itemList: Array<Record<string, unknown>> };
    expect(body.itemList[0]).toMatchObject({ actorId: ids.ADMIN, actorName: null });
  });

  it('a full page gives nextCursor, and the cursor is passed on to the next query', async () => {
    state.own = [item(C, 'identity', '2026-12-03T10:00:00.000Z'), item(B, 'identity', '2026-12-02T10:00:00.000Z')];
    const first = await (await get('?limit=2', admin)).json() as { itemList: unknown[]; pageInfo: { nextCursor: string } };
    expect(first.itemList).toHaveLength(2);
    expect(first.pageInfo.nextCursor).toEqual(expect.any(String));

    await get(`?limit=2&cursor=${first.pageInfo.nextCursor}`, admin);
    const sent = state.queries.at(-1)!;
    expect(sent.cursor).toEqual({ createdAt: new Date('2026-12-02T10:00:00.000Z'), id: B });
  });

  it('passes the filters on and rejects bad parameters with 400', async () => {
    await get(`?action=assetDeleted&objectType=asset&objectId=${OBJECT}&actorId=${ids.ADMIN}`, admin);
    expect(state.queries.at(-1)).toMatchObject({ action: 'assetDeleted', objectType: 'asset', objectId: OBJECT, actorId: ids.ADMIN });
    for (const bad of ['?limit=0', '?limit=101', '?limit=abc', '?cursor=zzz', '?objectId=nope', '?action=a;b']) {
      expect((await get(bad, admin)).status, bad).toBe(400);
    }
  });

  it('when catalog or community is down the answer is 503, not a log with a gap', async () => {
    state.catalogDown = true;
    expect((await get('', admin)).status).toBe(503);
  });
});
