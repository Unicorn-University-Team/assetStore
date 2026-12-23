import { test, expect, json, sql, objectExists } from './fixtures';

test('E2E-01 — Report and remove asset', async ({ s }) => {
  const asset = await s.upload(s.owner, true);
  const report = await s.uiReport(asset);
  expect((await s.account()).confirmedViolations).toBe(0);
  await s.decide(report, 'accept', true);
  expect((await s.account()).confirmedViolations).toBe(1);
  expect((await s.account(s.author)).confirmedViolations).toBe(0);
  const guest = await (await s.context()).newPage(); await guest.goto(`/assets/${asset.id}`);
  await expect(guest.getByRole('heading', { name: asset.name, exact: true })).toBeVisible();
  const content = await s.content(asset);
  await s.deleteAsset(asset, report);
  await s.assertDeletedAsset(asset, content, report);
  await guest.reload(); await expect(guest.getByRole('heading', { name: 'Asset not found', exact: true })).toBeVisible();
  await s.audit('assetDeleted', asset.id, 'catalog');
  expect((await s.account()).confirmedViolations).toBe(1);
});

test('E2E-02 — Report and reject', async ({ s }) => {
  const asset = await s.upload(s.owner, true); const before = await s.account();
  const report = await s.uiReport(asset); await s.decide(report, 'deny', true);
  expect((await s.storedReport(report.id)).status).toBe('rejected');
  expect(await s.account()).toEqual(before); expect((await s.account(s.author)).confirmedViolations).toBe(0);
  const page = await s.page(); await page.getByRole('button', { name: 'Rejected', exact: true }).click();
  await expect(page.getByRole('link', { name: asset.name, exact: true })).toBeVisible();
  const author = await s.page(s.author); await author.goto('/');
  await expect(author.getByRole('link', { name: new RegExp(asset.name) }).first()).toBeVisible();
  await author.goto(`/assets/${asset.id}`); await expect(author.getByRole('heading', { name: asset.name, exact: true })).toBeVisible();
  expect((await (await s.api(s.author)).get(`/api/assets/${asset.id}/download`)).status()).toBe(200);
  await s.audit('reportRejected', report.id);
});

test('E2E-03 — Repeated violations, suspension and account deletion', async ({ s }) => {
  test.setTimeout(180_000);
  const owned = await s.ownContent();
  // Every publication, report and acceptance in the primary five-violation journey uses the UI.
  const { assets, reports } = await s.suspend(true);
  const related = await s.content(assets[0]);
  const keys = await sql('catalog', 'SELECT file_key,preview_key FROM asset WHERE owner_id=$1', [s.owner.id]);
  const ownerPage = await s.page(s.owner); await ownerPage.goto('/my/assets/new');
  await expect(ownerPage.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  expect((await (await s.api(s.owner)).post('/api/assets', { multipart: s.multipart() })).status()).toBe(403);
  const page = await s.page(); await page.goto('/admin/users');
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: s.owner.username, exact: true }) });
  await expect(row.getByRole('cell')).toHaveText([s.owner.username, 'suspended', '5']);
  await row.getByRole('link').click();
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(6);
  for (const asset of assets) await expect(page.getByRole('cell', { name: asset.name, exact: true })).toBeVisible();
  await s.deleteAccount(true, true); expect(await s.account()).toMatchObject({ status: 'SUSPENDED', confirmedViolations: 5 });
  await s.deleteAccount(); await s.assertDeletedAccount(); await s.assertOwnContentDeleted(owned);
  await s.assertDeletedAsset(assets[0], related, reports[0]);
  for (const report of reports) {
    expect(await s.storedReport(report.id)).toMatchObject({ status: 'resolved', asset_id: null, asset_owner_id: s.owner.id });
    await s.audit('reportResolved', report.id);
  }
  for (const pair of keys) for (const key of [pair.file_key, pair.preview_key]) expect(await objectExists(key)).toBe(false);
  expect(await sql('catalog', 'SELECT id FROM asset WHERE owner_id=$1', [s.owner.id])).toEqual([]);
  const history = await json(await (await s.api()).get(`/api/reports?status=resolved&assetOwnerId=${s.owner.id}`));
  expect(history.itemList).toHaveLength(5);
});
