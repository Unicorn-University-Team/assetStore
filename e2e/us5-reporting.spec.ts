import { test, expect, json, sql, labels, reasons, baseURL } from './fixtures';

test.describe('US-5 — Reporting the asset', () => {
  test('TC-US5-01 registered user submits a report in the browser', async ({ s }) => {
    const asset = await s.upload();
    const report = await s.uiReport(asset);
    expect(await s.storedReport(report.id)).toMatchObject({ asset_id: asset.id, author_id: s.author.id, asset_owner_id: s.owner.id, reason: 'spam' });
    expect((await s.account()).confirmedViolations).toBe(0);
    expect((await (await s.api()).get(`/api/assets/${asset.id}`)).status()).toBe(200);
  });
  test('TC-US5-02 five permitted reasons are available and accepted', async ({ s }) => {
    const page = await s.page(s.author);
    const asset = await s.upload();
    await page.goto(`/assets/${asset.id}`);
    await page.getByRole('button', { name: 'Report this asset' }).click();
    await expect(page.getByRole('dialog').getByRole('radio')).toHaveCount(5);
    for (const label of labels) await expect(page.getByRole('dialog').getByRole('radio', { name: new RegExp(label) })).toBeVisible();
    for (const reason of reasons) {
      const another = await s.upload();
      const report = await s.report(another, s.author, reason);
      expect((await s.storedReport(report.id)).reason).toBe(reason);
    }
  });
  test('TC-US5-03 report persists as open with current creation time', async ({ s }) => {
    const asset = await s.upload();
    const [{ now: before }] = await sql('community', 'SELECT clock_timestamp() AS now');
    const report = await s.uiReport(asset);
    const stored = await s.storedReport(report.id);
    expect(stored.status).toBe('open');
    const [{ now: after }] = await sql('community', 'SELECT clock_timestamp() AS now');
    expect(stored.created_at.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(stored.created_at.getTime()).toBeLessThanOrEqual(after.getTime());
    expect(new Date(report.createdAt).getTime()).toBe(stored.created_at.getTime());
  });
  test('TC-US5-04 submission displays a success confirmation', async ({ s }) => {
    await s.uiReport(await s.upload());
    await expect((await s.page(s.author)).getByRole('status')).toContainText('Thanks, your report was sent.');
  });
  test('TC-US5-05 submitted report appears in the admin open list', async ({ s }) => {
    const asset = await s.upload();
    const report = await s.uiReport(asset);
    const page = await s.page();
    await page.goto('/admin/reports');
    await expect(page.getByRole('link', { name: asset.name, exact: true })).toHaveAttribute('href', `/admin/reports/${report.id}`);
    expect((await json(await (await s.api()).get(`/api/reports?status=open&assetOwnerId=${s.owner.id}`))).itemList.map((r: any) => r.id)).toContain(report.id);
  });
  test('TC-US5-06 duplicate open reports are refused without extra rows', async ({ s }) => {
    const asset = await s.upload();
    const report = await s.uiReport(asset);
    const api = await s.api(s.author);
    const responses = await Promise.all([api.post(`/api/assets/${asset.id}/reports`, { data: { reason: 'other' } }), api.post(`/api/assets/${asset.id}/reports`, { data: { reason: 'spam' } })]);
    for (const response of responses) expect(response.status()).toBe(409);
    expect(await sql('community', 'SELECT id FROM report WHERE author_id=$1 AND asset_id=$2', [s.author.id, asset.id])).toEqual([{ id: report.id }]);
    await (await s.page(s.author)).reload();
    const page = await s.page(s.author);
    await page.getByRole('button', { name: 'Report this asset' }).click();
    await page.getByRole('radio', { name: /Something else/ }).check();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Send report', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('already reported this asset');
    expect((await s.account()).confirmedViolations).toBe(0);
  });
  test('TC-US5-07 guest is redirected to login and API denies reporting', async ({ s }) => {
    const asset = await s.upload();
    const guest = await s.context();
    const page = await guest.newPage();
    await page.goto(`/assets/${asset.id}`);
    await page.getByRole('button', { name: 'Report this asset' }).click();
    await expect(page).toHaveURL(baseURL + '/login');
    expect((await guest.request.post(`/api/assets/${asset.id}/reports`, { data: { reason: 'spam' } })).status()).toBe(401);
    expect(await sql('community', 'SELECT id FROM report WHERE asset_id=$1', [asset.id])).toEqual([]);
  });
  test('TC-US5-08 absent and invalid reasons are rejected', async ({ s }) => {
    const asset = await s.upload();
    const page = await s.page(s.author);
    await page.goto(`/assets/${asset.id}`);
    await page.getByRole('button', { name: 'Report this asset' }).click();
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
    for (const data of [{}, { reason: '' }, { reason: null }, { reason: 'invalid' }, { reason: ['spam'] }]) {
      expect((await (await s.api(s.author)).post(`/api/assets/${asset.id}/reports`, { data })).status()).toBe(400);
    }
    expect(await sql('community', 'SELECT id FROM report WHERE asset_id=$1', [asset.id])).toEqual([]);
  });
  test('TC-US5-09 cancellation creates no report', async ({ s }) => {
    const asset = await s.upload();
    const page = await s.page(s.author);
    await page.goto(`/assets/${asset.id}`);
    await page.getByRole('button', { name: 'Report this asset' }).click();
    await page.getByRole('radio', { name: /Spam or misleading/ }).check();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Report this asset' })).toBeVisible();
    expect(await sql('community', 'SELECT id FROM report WHERE asset_id=$1', [asset.id])).toEqual([]);
    expect((await s.account()).confirmedViolations).toBe(0);
  });
});
