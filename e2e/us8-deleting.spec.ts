import { randomUUID } from 'node:crypto';
import { test, expect, sql, json, baseURL, objectExists } from './fixtures';

test.describe('US-8 — Deleting the user', () => {
  test('TC-US8-01 four confirmed violations leave the user active', async ({ s }) => {
    await s.suspend(false, 4); expect(await s.account()).toMatchObject({ status: 'ACTIVE', confirmedViolations: 4, suspendedAt: null });
  });
  test('TC-US8-02 fifth confirmed violation suspends the user automatically', async ({ s }) => {
    await s.suspend(); const account = await s.account();
    expect(account).toMatchObject({ status: 'SUSPENDED', confirmedViolations: 5 }); expect(account.suspendedAt).not.toBeNull();
  });
  test('TC-US8-03 suspended user cannot publish through UI or API', async ({ s }) => {
    await s.suspend(); const before = await sql('catalog', 'SELECT id FROM asset WHERE owner_id=$1 ORDER BY id', [s.owner.id]);
    // Keep the real pre-suspension cookie: backend must check current account status.
    const api = await s.api(s.owner);
    expect((await api.post('/api/assets', { multipart: s.multipart() })).status()).toBe(403);
    const page = await s.page(s.owner); await page.goto('/my/assets/new');
    await expect(page.getByText('This account cannot publish assets.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
    expect(await sql('catalog', 'SELECT id FROM asset WHERE owner_id=$1 ORDER BY id', [s.owner.id])).toEqual(before);
  });
  test('TC-US8-04 admin sees the account in Suspended users', async ({ s }) => {
    await s.suspend(); const page = await s.page(); await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'Suspended users', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: s.owner.username, exact: true })).toBeVisible();
  });
  test('TC-US8-05 suspended list displays username status and violation count', async ({ s }) => {
    await s.suspend(); const page = await s.page(); await page.goto('/admin/users');
    const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: s.owner.username, exact: true }) });
    await expect(row.getByRole('cell')).toHaveText([s.owner.username, 'suspended', '5']);
  });
  test('TC-US8-06 admin opens profile and sees all five confirmed violations', async ({ s }) => {
    const { assets, reports } = await s.suspend(); const page = await s.page(); await page.goto('/admin/users');
    await page.getByRole('link', { name: s.owner.username, exact: true }).click();
    await expect(page.getByRole('heading', { name: s.owner.username, exact: true })).toBeVisible();
    await expect(page.getByRole('table').getByRole('row')).toHaveCount(6);
    for (const asset of assets) await expect(page.getByRole('cell', { name: asset.name, exact: true })).toBeVisible();
    const history = await json(await (await s.api()).get(`/api/reports?status=resolved&assetOwnerId=${s.owner.id}`));
    expect(history.itemList.map((r: any) => r.id).sort()).toEqual(reports.map(r => r.id).sort());
  });
  test('TC-US8-07 delete account opens a confirmation dialog', async ({ s }) => {
    await s.suspend(); const page = await s.page(); await page.goto(`/admin/users/${s.owner.id}`);
    await page.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByRole('alertdialog', { name: 'Delete this account?' })).toContainText('permanently deleted');
    expect((await s.account()).status).toBe('SUSPENDED');
  });
  test('TC-US8-08 cancelling deletion preserves the suspended account', async ({ s }) => {
    await s.suspend(); const before = await s.account(); await s.deleteAccount(true, true);
    expect(await s.account()).toEqual(before);
    expect(await sql('identity', "SELECT * FROM audit_log WHERE action='userDeleted' AND object_id=$1", [s.owner.id])).toEqual([]);
  });
  test('TC-US8-09 confirmation permanently deletes the account', async ({ s }) => {
    await s.suspend(); await s.deleteAccount(); await s.assertDeletedAccount();
    const page = await s.page(); await page.goto(`/admin/users/${s.owner.id}`);
    await expect(page.getByRole('heading', { name: 'Account not found', exact: true })).toBeVisible();
  });
  test('TC-US8-10 deletion follows documented content rules and preserves history', async ({ s }) => {
    const owned = await s.ownContent(); const { assets, reports } = await s.suspend(); const related = await s.content(assets[0]);
    const keys = await sql('catalog', 'SELECT file_key,preview_key FROM asset WHERE owner_id=$1', [s.owner.id]);
    await s.deleteAccount(); await s.assertDeletedAccount(); await s.assertOwnContentDeleted(owned);
    await s.assertDeletedAsset(assets[0], related, reports[0]);
    expect(await sql('catalog', 'SELECT id FROM asset WHERE owner_id=$1', [s.owner.id])).toEqual([]);
    for (const pair of keys) for (const key of [pair.file_key, pair.preview_key]) expect(await objectExists(key)).toBe(false);
    for (const report of reports) expect(await s.storedReport(report.id)).toMatchObject({ status: 'resolved', asset_id: null, asset_owner_id: s.owner.id });
  });
  test('TC-US8-11 admin receives deletion success confirmation', async ({ s }) => {
    await s.suspend(); await s.deleteAccount();
    await expect((await s.page()).getByRole('status').filter({ hasText: `${s.owner.username} was deleted.` })).toBeVisible();
    await s.assertDeletedAccount();
  });
  test('TC-US8-12 deleted user is absent from both user lists and cannot log in', async ({ s }) => {
    await s.suspend(); await s.deleteAccount(); await s.assertDeletedAccount();
    const page = await s.page(); await expect(page.getByRole('link', { name: s.owner.username, exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Active', exact: true }).click();
    await expect(page.getByRole('link', { name: s.owner.username, exact: true })).toHaveCount(0);
    // UI login must also fail; no old owner cookies enter this browser.
    const guest = await s.context(); const login = await guest.newPage(); await login.goto('/login');
    await login.getByLabel('E-mail').fill(s.owner.email); await login.getByLabel('Password').fill(s.owner.password);
    const response = login.waitForResponse(r => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
    await login.locator('form').getByRole('button', { name: /Log in/ }).click();
    expect((await response).status()).toBe(401); await expect(login).toHaveURL(baseURL + '/login');
    await expect(login.getByRole('alert')).toContainText('Invalid email or password.');
  });
  test('TC-US8-13 active user is ineligible for deletion', async ({ s }) => {
    await s.suspend(false, 4); const before = await s.account(); const page = await s.page(); await page.goto(`/admin/users/${s.owner.id}`);
    await expect(page.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0);
    expect((await (await s.api()).delete(`/api/users/${s.owner.id}`)).status()).toBe(409);
    expect(await s.account()).toEqual(before);
  });
  test('TC-US8-14 normal user cannot delete another suspended account', async ({ s }) => {
    await s.suspend(); const before = await s.account(); const page = await s.page(s.author); await page.goto(`/admin/users/${s.owner.id}`);
    await expect(page.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0);
    expect((await (await s.api(s.author)).delete(`/api/users/${s.owner.id}`)).status()).toBe(403);
    expect(await s.account()).toEqual(before);
  });
  test('TC-US8-15 deleting an unknown or already deleted account returns 404', async ({ s }) => {
    const api = await s.api(); const unknown = randomUUID();
    const response = await api.delete(`/api/users/${unknown}`); expect(response.status()).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'User account does not exist.' });
    await s.suspend(); await s.deleteAccount(false);
    expect((await api.delete(`/api/users/${s.owner.id}`)).status()).toBe(404);
    expect(await sql('identity', "SELECT id FROM audit_log WHERE object_id=$1 AND action='userDeleted'", [s.owner.id])).toHaveLength(1);
    const page = await s.page(); await page.goto(`/admin/users/${unknown}`);
    await expect(page.getByRole('heading', { name: 'Account not found', exact: true })).toBeVisible();
  });
  test('TC-US8-16 controlled related-data deletion failure preserves suspended account', async ({ s }) => {
    const own = await s.ownContent(); await s.suspend(); const before = await s.account();
    // Test-only PostgreSQL fault. No application interception, status mutation or API mock.
    // The trigger is limited to this fixture's review and always removed, including assertion failures.
    await sql('community', `CREATE FUNCTION acceptance_fail_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF OLD.author_id = '${s.owner.id}'::uuid THEN RAISE EXCEPTION 'Acceptance injected deletion failure'; END IF; RETURN OLD; END $$`);
    try {
      await sql('community', 'CREATE TRIGGER acceptance_fail_delete BEFORE DELETE ON review FOR EACH ROW EXECUTE FUNCTION acceptance_fail_delete()');
      const page = await s.page(); await page.goto(`/admin/users/${s.owner.id}`);
      await page.getByRole('button', { name: 'Delete account', exact: true }).click();
      const pending = page.waitForResponse(r => r.url().endsWith(`/api/users/${s.owner.id}`) && r.request().method() === 'DELETE');
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete account', exact: true }).click();
      const response = await pending; expect([502, 503]).toContain(response.status());
      await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText('account was not deleted');
      await expect(page.getByRole('status')).toHaveCount(0);
      expect(await s.account()).toEqual(before);
      expect(await sql('identity', "SELECT * FROM audit_log WHERE action='userDeleted' AND object_id=$1", [s.owner.id])).toEqual([]);
      expect(await sql('community', 'SELECT id FROM review WHERE author_id=$1 AND asset_id=$2', [s.owner.id, own.foreign.id])).toHaveLength(1);
      expect(await sql('catalog', 'SELECT id FROM asset WHERE owner_id=$1', [s.owner.id])).toHaveLength(5);
      s.evidence['controlled-failure'] = { status: response.status(), account: before, accountRetained: true, successNotice: false };
    } finally {
      await sql('community', 'DROP TRIGGER IF EXISTS acceptance_fail_delete ON review');
      await sql('community', 'DROP FUNCTION IF EXISTS acceptance_fail_delete()');
    }
    // A real retry succeeds once the storage fault is removed.
    await s.deleteAccount(); await s.assertDeletedAccount();
  });
});
