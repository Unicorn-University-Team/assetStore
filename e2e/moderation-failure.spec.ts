import { test, expect, sql, objectExists } from './fixtures';

// Supplemental case derived from the latest Business Model, US-3 alternative 4 (p.12),
// applied to the separate asset deletion performed by the admin in US-6.
test('TC-US6-14 related-data deletion failure must retain the reported asset', async ({ s }) => {
  const asset = await s.upload(); const report = await s.report(asset); await s.decide(report, 'accept');
  const content = await s.content(asset);
  await sql('community', `CREATE FUNCTION acceptance_fail_asset_delete() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF OLD.asset_id = '${asset.id}'::uuid THEN RAISE EXCEPTION 'Acceptance injected asset content failure'; END IF; RETURN OLD; END $$`);
  try {
    await sql('community', 'CREATE TRIGGER acceptance_fail_asset_delete BEFORE DELETE ON review FOR EACH ROW EXECUTE FUNCTION acceptance_fail_asset_delete()');
    const page = await s.page(); await page.goto(`/admin/reports/${report.id}`);
    await page.getByRole('button', { name: 'Delete asset', exact: true }).click();
    const pending = page.waitForResponse(r => r.url().endsWith(`/api/assets/${asset.id}`) && r.request().method() === 'DELETE');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete asset', exact: true }).click();
    const response = await pending; expect([502, 503]).toContain(response.status());
    await expect(page.getByRole('alert')).toBeVisible();
    const assetResponse = await (await s.api()).get(`/api/assets/${asset.id}`);
    const actual = {
      deletionResponse: response.status(), assetResponse: assetResponse.status(),
      assetRows: await sql('catalog', 'SELECT id FROM asset WHERE id=$1', [asset.id]),
      reviews: await sql('community', 'SELECT id FROM review WHERE asset_id=$1', [asset.id]),
      report: await s.storedReport(report.id),
      fileExists: await objectExists(content.stored.file_key), previewExists: await objectExists(content.stored.preview_key),
    };
    s.evidence['asset-deletion-failure'] = actual;
    // Keep this a normal failing acceptance assertion until the application is fixed.
    expect(assetResponse.status(), 'Business Model US-3 A4: the asset must remain available when related data cannot be deleted').toBe(200);
    expect(actual.assetRows).toHaveLength(1);
    expect(actual.fileExists).toBe(true); expect(actual.previewExists).toBe(true);
  } finally {
    await sql('community', 'DROP TRIGGER IF EXISTS acceptance_fail_asset_delete ON review');
    await sql('community', 'DROP FUNCTION IF EXISTS acceptance_fail_asset_delete()');
  }
});
