import { test, expect, json, sql } from './fixtures';

test.describe('US-7 — Denying the report', () => {
  test('TC-US7-01 admin opens an open report', async ({ s }) => {
    const asset = await s.upload(); const report = await s.report(asset);
    const page = await s.page(); await page.goto('/admin/reports');
    await page.getByRole('link', { name: asset.name, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Deny report', exact: true })).toBeVisible();
    expect((await s.storedReport(report.id)).status).toBe('open');
  });
  test('TC-US7-02 admin denies a report using confirmation', async ({ s }) => {
    const report = await s.report(await s.upload()); await s.decide(report, 'deny', true);
    expect((await s.storedReport(report.id)).status).toBe('rejected');
  });
  test('TC-US7-03 rejection persists its actor and date', async ({ s }) => {
    const report = await s.report(await s.upload()); const before = Date.now(); await s.decide(report, 'deny', true);
    const stored = await s.storedReport(report.id); expect(stored).toMatchObject({ status: 'rejected', decided_by: s.admin.id });
    expect(stored.decided_at.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(stored.decided_at.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });
  test('TC-US7-04 rejection is recorded in the audit log', async ({ s }) => {
    const report = await s.report(await s.upload()); await s.decide(report, 'deny', true); await s.audit('reportRejected', report.id);
    const logs = await json(await (await s.api()).get(`/api/audit-log?action=reportRejected&objectId=${report.id}`));
    expect(logs.itemList).toHaveLength(1); expect(logs.itemList[0].actorId).toBe(s.admin.id);
  });
  test('TC-US7-05 rejected report leaves open filter and appears under rejected', async ({ s }) => {
    const asset = await s.upload(); const report = await s.report(asset); await s.decide(report, 'deny', true);
    const page = await s.page(); await expect(page.getByRole('link', { name: asset.name, exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Rejected', exact: true }).click();
    await expect(page.getByRole('link', { name: asset.name, exact: true })).toHaveAttribute('href', `/admin/reports/${report.id}`);
  });
  test('TC-US7-06 rejected report leaves the asset publicly available', async ({ s }) => {
    const asset = await s.upload(); await s.decide(await s.report(asset), 'deny', true);
    const page = await (await s.context()).newPage(); await page.goto(`/assets/${asset.id}`);
    await expect(page.getByRole('heading', { name: asset.name, exact: true })).toBeVisible();
    expect((await (await s.api()).get(`/api/assets/${asset.id}/download`)).status()).toBe(200);
    expect((await json(await (await s.api()).get(`/api/assets?name=${encodeURIComponent(asset.name)}`))).itemList.map((a: any) => a.id)).toContain(asset.id);
  });
  test('TC-US7-07 rejection leaves the owner account unchanged', async ({ s }) => {
    const before = await s.account(); const report = await s.report(await s.upload()); await s.decide(report, 'deny', true);
    expect(await s.account()).toEqual(before);
  });
  test('TC-US7-08 rejection adds no confirmed violations', async ({ s }) => {
    const report = await s.report(await s.upload()); await s.decide(report, 'deny', true);
    expect((await s.account()).confirmedViolations).toBe(0); expect((await s.account(s.author)).confirmedViolations).toBe(0);
    expect(await sql('identity', 'SELECT * FROM user_violation WHERE report_id=$1', [report.id])).toEqual([]);
    expect(await sql('community', "SELECT * FROM audit_log WHERE action='reportResolved' AND object_id=$1", [report.id])).toEqual([]);
  });
  test('TC-US7-09 rejected reports cannot be reopened or accepted', async ({ s }) => {
    const report = await s.report(await s.upload()); await s.decide(report, 'deny');
    const before = await s.storedReport(report.id); const api = await s.api();
    for (const action of ['accept', 'deny']) expect((await api.post(`/api/reports/${report.id}/${action}`)).status()).toBe(409);
    // No reopen/update operation is defined in this API; an unsupported direct update must not mutate it.
    expect((await api.patch(`/api/reports/${report.id}`, { data: { status: 'open' } })).status()).toBe(404);
    const page = await s.page(); await page.goto(`/admin/reports/${report.id}`);
    for (const name of ['Accept report', 'Deny report', 'Reopen']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    expect(await s.storedReport(report.id)).toEqual(before); expect((await s.account()).confirmedViolations).toBe(0);
  });
  test('TC-US7-10 normal user cannot deny through UI or API', async ({ s }) => {
    const report = await s.report(await s.upload()); const page = await s.page(s.author); await page.goto(`/admin/reports/${report.id}`);
    await expect(page.getByRole('button', { name: 'Deny report', exact: true })).toHaveCount(0);
    expect((await (await s.api(s.author)).post(`/api/reports/${report.id}/deny`)).status()).toBe(403);
    expect((await s.storedReport(report.id)).status).toBe('open'); expect((await s.account()).confirmedViolations).toBe(0);
  });
});
