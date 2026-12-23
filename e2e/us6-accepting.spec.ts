import { test, expect, json, sql, baseURL } from './fixtures';

test.describe('US-6 — Accepting the report', () => {
  test('TC-US6-01 admin opens reports with the open filter', async ({ s }) => {
    const asset = await s.upload(); await s.report(asset);
    const closedAsset = await s.upload(); await s.decide(await s.report(closedAsset), 'deny');
    const page = await s.page(); await page.goto('/admin/reports');
    await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('link', { name: asset.name, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: closedAsset.name, exact: true })).toHaveCount(0);
  });
  test('TC-US6-02 report detail shows asset owner author reason and date', async ({ s }) => {
    const asset = await s.upload(); const report = await s.report(asset);
    const page = await s.page(); await page.goto(`/admin/reports/${report.id}`);
    await expect(page.getByRole('heading', { name: asset.name, exact: true })).toBeVisible();
    for (const text of [s.owner.username, s.author.username, 'Spam or misleading']) await expect(page.locator('dl')).toContainText(text);
    await expect(page.locator('dl > div').filter({ has: page.locator('dt', { hasText: 'Reported on' }) }).locator('dd')).not.toBeEmpty();
    const detail = await json(await (await s.api()).get(`/api/reports/${report.id}`));
    expect(detail).toMatchObject({ assetId: asset.id, assetOwnerId: s.owner.id, authorId: s.author.id, createdAt: report.createdAt, reason: 'spam' });
  });
  test('TC-US6-03 admin accepts through the confirmation dialog', async ({ s }) => {
    const report = await s.report(await s.upload());
    await s.decide(report, 'accept', true);
    await expect((await s.page()).getByRole('button', { name: 'Accept report', exact: true })).toHaveCount(0);
    expect((await s.storedReport(report.id)).status).toBe('resolved');
  });
  test('TC-US6-04 acceptance persists resolved decision actor and date', async ({ s }) => {
    const report = await s.report(await s.upload());
    const before = Date.now(); await s.decide(report, 'accept', true);
    const stored = await s.storedReport(report.id);
    expect(stored).toMatchObject({ status: 'resolved', decided_by: s.admin.id });
    expect(stored.decided_at.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(stored.decided_at.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });
  test('TC-US6-05 acceptance is recorded in the audit log', async ({ s }) => {
    const report = await s.report(await s.upload()); await s.decide(report, 'accept', true);
    await s.audit('reportResolved', report.id);
    const logs = await json(await (await s.api()).get(`/api/audit-log?action=reportResolved&objectId=${report.id}`));
    expect(logs.itemList).toHaveLength(1);
    expect(logs.itemList[0]).toMatchObject({ actorId: s.admin.id, objectId: report.id, action: 'reportResolved', service: 'community' });
  });
  test('TC-US6-06 only the asset owner gets exactly one violation', async ({ s }) => {
    const report = await s.report(await s.upload()); await s.decide(report, 'accept', true);
    expect((await s.account()).confirmedViolations).toBe(1);
    expect((await s.account(s.author)).confirmedViolations).toBe(0);
    expect(await sql('identity', 'SELECT report_id,user_id FROM user_violation WHERE report_id=$1', [report.id])).toEqual([{ report_id: report.id, user_id: s.owner.id }]);
  });
  test('TC-US6-07 acceptance preserves both asset and owner', async ({ s }) => {
    const asset = await s.upload(); await s.decide(await s.report(asset), 'accept', true);
    expect(await s.account()).toMatchObject({ id: s.owner.id, status: 'ACTIVE', confirmedViolations: 1 });
    const page = await s.page(s.author); await page.goto(`/assets/${asset.id}`);
    await expect(page.getByRole('heading', { name: asset.name, exact: true })).toBeVisible();
    expect((await (await s.api()).get(`/api/assets/${asset.id}/download`)).status()).toBe(200);
  });
  test('TC-US6-08 accepting the fifth report automatically suspends the owner', async ({ s }) => {
    await s.suspend(false, 4);
    expect(await s.account()).toMatchObject({ status: 'ACTIVE', confirmedViolations: 4 });
    await s.decide(await s.report(await s.upload()), 'accept', true);
    expect(await s.account()).toMatchObject({ status: 'SUSPENDED', confirmedViolations: 5 });
    expect((await s.account(s.author)).confirmedViolations).toBe(0);
    expect((await sql('identity', 'SELECT id FROM session WHERE user_id=$1 AND revoked_at IS NULL', [s.owner.id]))).toEqual([]);
  });
  test('TC-US6-09 accepting a resolved report again changes nothing', async ({ s }) => {
    const report = await s.report(await s.upload()); await s.decide(report, 'accept');
    const before = await s.storedReport(report.id);
    expect((await (await s.api()).post(`/api/reports/${report.id}/accept`)).status()).toBe(409);
    expect(await s.storedReport(report.id)).toEqual(before);
    expect((await s.account()).confirmedViolations).toBe(1); await s.audit('reportResolved', report.id);
  });
  test('TC-US6-10 normal user cannot accept through UI or API', async ({ s }) => {
    const report = await s.report(await s.upload()); const page = await s.page(s.author);
    await page.goto(`/admin/reports/${report.id}`);
    await expect(page.getByRole('button', { name: 'Accept report', exact: true })).toHaveCount(0);
    expect((await (await s.api(s.author)).post(`/api/reports/${report.id}/accept`)).status()).toBe(403);
    expect((await s.storedReport(report.id)).status).toBe('open'); expect((await s.account()).confirmedViolations).toBe(0);
  });
  test('TC-US6-11 admin separately deletes an accepted asset', async ({ s }) => {
    const asset = await s.upload(); const report = await s.report(asset); await s.decide(report, 'accept', true);
    expect((await (await s.api()).get(`/api/assets/${asset.id}`)).status()).toBe(200);
    await s.deleteAsset(asset, report); await s.audit('assetDeleted', asset.id, 'catalog');
    expect((await s.storedReport(report.id)).status).toBe('resolved');
  });
  test('TC-US6-12 deletion removes files and related data but retains collections and history', async ({ s }) => {
    const asset = await s.upload(); const report = await s.report(asset); await s.decide(report, 'accept');
    const content = await s.content(asset); await s.deleteAsset(asset, report); await s.assertDeletedAsset(asset, content, report);
  });
  test('TC-US6-13 deleted asset disappears from catalogue and downloads', async ({ s }) => {
    const asset = await s.upload(); const report = await s.report(asset); await s.decide(report, 'accept');
    await s.deleteAsset(asset, report);
    const page = await s.page(s.author); await page.goto('/');
    await expect(page.getByRole('link', { name: asset.name, exact: true })).toHaveCount(0);
    expect((await json(await (await s.api()).get(`/api/assets?name=${encodeURIComponent(asset.name)}`))).itemList).toEqual([]);
    await page.goto(`/assets/${asset.id}`); await expect(page.getByRole('heading', { name: 'Asset not found', exact: true })).toBeVisible();
    expect((await (await s.api()).get(`/api/assets/${asset.id}/download`)).status()).toBe(404);
  });
});
