# Acceptance execution report — US-5 to US-8

## Acceptance conclusion

**NOT ACCEPTED.** All **51 originally requested cases passed**, including all 48 numbered criteria, the three complete browser journeys and the controlled account-deletion failure case TC-US8-16. Supplemental TC-US6-14 reproducibly exposes **DEF-US6-001 (High)**: admin asset deletion irreversibly removes the asset/files even when related-data deletion fails, contradicting the latest Business Model US-3 alternative 4, used by the US-6 delete action.

The testing deliverables are implemented and executed; application acceptance and closing this MUST HAVE ticket as fully accepted require a team decision on the defect, an authorized application fix, and a rerun. No business logic was changed to obtain passing tests. The defect test remains an ordinary failing test, with no skip, expected-failure marker or retry masking.

## Execution identity and environment

- Execution date: **21 December 2026**, Europe/Prague; machine timestamps below are UTC.
- Branch: `test/e2e-acceptance-us5-us8`.
- Tested source commit: `e9fa18b2b7798688969c781991a29f9aa97cf41a`. Later documentation-only commits record these results; application code remains identical to base `65b200a`.
- First completed verification: `2026-12-21T18:43:40.049Z`, 51.63 seconds including startup.
- Repeat from freshly recreated databases: `2026-12-21T18:46:50.808Z`, 52.15 seconds including startup.
- Both completed verifications: **51 PASS, 1 FAIL, 0 BLOCKED, 0 NOT RUN, 0 flaky, 0 retries**.
- Host: macOS ARM64; Node 24.15.0, npm 11.12.1; Docker Desktop 4.87.0; PostgreSQL 17 image.
- Playwright 1.66.1, Chromium 161.0.8219.4; S3rver 3.7.1; Vitest 5.1.1; Vite 8.3.4; React 19.3.0; Prisma client 7.10.1.
- Dedicated loopback environment, fresh test databases, generated test admin, unique users/assets and local S3-compatible file storage. No production database, project AWS bucket or real user account was used. No mail was sent.
- The current Business Model PDF (20 December 2026) and older local exports were read and compared. Source identity, page references, approved-rule questions, environment details and exact commands are in [the plan](acceptance-test-plan-us5-us8.md).

## Execution statistics and coverage

| Scope | Implemented | Executed | PASS | FAIL | BLOCKED | NOT RUN |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| US-5 individual criteria | 9 | 9 | 9 | 0 | 0 | 0 |
| US-6 requested individual criteria | 13 | 13 | 13 | 0 | 0 | 0 |
| US-7 individual criteria | 10 | 10 | 10 | 0 | 0 | 0 |
| US-8 individual criteria | 16 | 16 | 16 | 0 | 0 | 0 |
| E2E-01 / E2E-02 / E2E-03 | 3 | 3 | 3 | 0 | 0 | 0 |
| Supplemental US-6 failure path | 1 | 1 | 0 | 1 | 0 | 0 |
| **Total** | **52** | **52** | **51** | **1** | **0** | **0** |

Overall pass rate: **98.08% (51/52)**. Requested-case pass rate: **100% (51/51)**. Requirement ID coverage: all 48 requested criteria and all three business journeys implemented and executed. Execution is complete; the passing original cases do not override the additional observed deletion defect.

| Story | Business evidence |
| --- | --- |
| US-5 | Real report dialog, five accepted reasons, UTC creation date, open status, notification/admin visibility, duplicate prevention, guest and invalid-input refusal, cancellation; creation leaves owner/asset unchanged. |
| US-6 | Real admin acceptance; resolved/audit; exact owner attribution; 4/5 boundary; idempotency; backend authorization; separate deletion; object and related-row removal; retained history. Supplemental failure path FAIL. |
| US-7 | Real admin rejection, audit and filters; asset/account/counters preserved; closed decisions and user API access refused. |
| US-8 | Five real acceptances; suspended publication refusal; list/profile/history; confirmation/cancellation; permanent documented cascade, missing accounts, normal-user/active-account restrictions; injected database failure retains suspended account and retry succeeds. |

## Identified defects

### DEF-US6-001 — Asset and files are lost when related-data cleanup fails

- Related User Story: **US-6**, separate asset deletion; underlying **US-3 A4**.
- Severity: **High** (irreversible content loss and dangling moderation/review references on a reported error).
- Status: Open; reproduced in both complete verification runs. No application fix authorized or applied.
- Requirement: primary Business Model dated 20 December 2026, US-3 alternative 4, p.12: a related-data cleanup error must leave the asset undeleted. US-6 p.22 uses this same asset-deletion operation.
- Preconditions: published asset with stored file/preview, resolved report and a review/collection link/open/rejected report; admin logged in; dedicated test environment only.
- Steps to reproduce:
  1. Run `npm run e2e -- --grep TC-US6-14`.
  2. The test publishes an asset, accepts a report and creates related content through real APIs.
  3. A fixture-scoped PostgreSQL trigger makes deletion of that asset's review raise an exception.
  4. In the browser, open its resolved report, click Delete asset and confirm.
  5. Read the response, asset endpoint/database and local S3 objects; the trigger is removed in finally.
- Expected: administrator sees an error; asset row and file/preview survive; no success or irreversible deletion occurs.
- Actual: DELETE returned **502** and the UI displayed an error; subsequent asset GET returned **404**; catalog asset rows were **[]**; fileExists **false**, previewExists **false**; community review remained (1 row) and resolved report still retained the now-missing asset ID. The failing assertion expected asset GET 200 and received 404.
- Evidence: [committed persisted observation](acceptance-execution-us5-us8.json), case `TC-US6-14`; local [screenshot](../../test-results/moderation-failure-TC-US6--e3565-t-retain-the-reported-asset/test-failed-1.png), [trace](../../test-results/moderation-failure-TC-US6--e3565-t-retain-the-reported-asset/trace.zip), [error context](../../test-results/moderation-failure-TC-US6--e3565-t-retain-the-reported-asset/error-context.md), `.e2e/community.log` for the injected SQL error, `.e2e/full-run-2.log` and `.e2e/full-run-repeat.log`.
- Code review correlation: `services/catalog/src/controllers/asset.controller.ts` removes the catalog row through AssetModel.remove before calling community cleanup, then removes both objects even when community rejects the deletion. This ordering explains the reproduced outcome; it was not changed.

No other application defect was established by these executed tests. Development harness failures (initial dialog/label selectors, transient status elements, unrestricted radio selection and pg's local-time parsing) were corrected before the two complete verification runs. The first sandboxed regression command failed to bind localhost; it was rerun successfully with local socket access. These environment/test-code failures are not counted as application defects or final acceptance outcomes. Failed development logs remain locally under `.e2e/`.

## Regression and build validation

| Check | Actual result | Evidence |
| --- | --- | --- |
| `npm test` | **215 passed**, 2 existing skipped authentication cases, 1 existing expected-failure US-10 case; 218 cases total; process exit 0 | `.e2e/regression-final.log` |
| Identity | 77 passed, 2 existing skips | same log |
| Catalog | 41 Vitest + 7 Node tests passed | same log |
| Community | 80 passed + 1 existing expected failure | same log |
| Mailer | 10 passed | same log |
| `npm run typecheck` | PASS | `.e2e/backend-typecheck.log` |
| `npm run build` | PASS across backend workspaces | `.e2e/backend-build.log` |
| `npm run lint --prefix frontend -- --deny-warnings` | PASS | `.e2e/frontend-lint.log` |
| `npm run build --prefix frontend` | PASS; existing large model-viewer chunk advisory | `.e2e/frontend-build.log` |
| `npm run e2e:typecheck` | PASS | terminal execution |
| `npm run typecheck:tests -w @assetstore/catalog` | PASS | `.e2e/catalog-test-typecheck.log` |
| Real migrations | All 4 identity, 6 catalog and 11 community migrations applied successfully on empty test databases on each launch | complete-run logs |

Existing skips/expected failure were neither added nor modified and are separate from the new Playwright suite, which has no skipped/expected-failure tests. Remote CI, Docker application-image builds and mailer database migrations were not run for this browser-test change.

## Artifacts and reproducibility

[Compact committed execution evidence](acceptance-execution-us5-us8.json) contains both completed run summaries, individual durations/statuses and inspected persisted state without credentials. Rich artifacts stay local and ignored by Git: `playwright-report/index.html`, `test-results/`, `.e2e/results.json`, `.e2e/verification-first.json`, service logs and execution logs. Per-test JSON and browser HTTP log attachments are available inside the HTML report; failures additionally retain screenshots, trace and error context.

Open the latest report with `npm run e2e:report`. Open the defect trace with:

```bash
npx playwright show-trace test-results/moderation-failure-TC-US6--e3565-t-retain-the-reported-asset/trace.zip
```

A normal complete rerun uses `npm run e2e` and currently exits **1** because DEF-US6-001 remains open. `npm run e2e -- --grep-invert TC-US6-14` selects the 51 original requested cases for diagnostics, but does not establish full acceptance or resolve the defect. Running again overwrites the latest rich report/results, so copy needed evidence before rerunning. The committed summary preserves this execution's observations.

## Known limitations and manual follow-up

- Only Chromium on local Vite with three real services/PostgreSQL and a local S3 emulator was exercised. Staging Caddy/TLS, actual S3/IAM/storage failures, other browsers, mobile layout and mail delivery need separately authorized environment checks.
- The latest PDF delegates approved account-content rules; detailed checks follow existing README rules. The team should confirm that policy's approval, define history/audit retention/anonymization and clarify object-storage failure handling for account deletion. No additional undocumented cascades were invented.
- Fault tests cover deterministic SQL cleanup failure, not every possible outage/concurrent admin race or globally atomic cleanup across three databases.
- `npm audit` after installing test tooling reported 8 dependency findings (1 moderate, 6 high, 1 critical), compared with 4 reported after Playwright-only installation. The local S3 emulator adds legacy test dependencies; it binds loopback and uses disposable data. Audit details remain in `.e2e/dependency-audit.json`. Dependencies/application code were not upgraded outside this testing task.
- Before accepting the release, authorize/fix DEF-US6-001 and rerun the full suite; review the stored screenshots/trace and approve the deletion/retention policy. The testing work is complete, but the functionality is **NOT ACCEPTED** with this High defect open.

## Detailed test results

Each actual PASS below means its browser/API/database assertions really completed successfully in the latest run. A PASS is not inferred from source inspection. Preconditions and expected behavior are copied from the written plan to keep the report reviewable on its own. Per-case evidence includes inspected accounts/reports/audit/deletion snapshots and the HTML attachments.

### TC-US5-01 — Register an asset report

- Related User Story: US-5.
- Test objective: Register an asset report.
- Preconditions: Active owner has a published asset; a different user is signed in.
- Test steps: Open asset; click Report this asset; choose Spam; Continue; Send report.
- Expected result: 201; report references the correct asset, owner and author; owner violations stay zero; asset stays available.
- Actual result: All executable assertions completed successfully — owner_f6c0abe0-cb3: ACTIVE, confirmedViolations=0; author_93586fab-8f8: ACTIVE, confirmedViolations=0 (675 ms).
- Status: **PASS**.
- Evidence: [test source line 4](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US5-02 — Verify permitted reasons

- Related User Story: US-5.
- Test objective: Verify permitted reasons.
- Preconditions: Active reporter views a published asset.
- Test steps: Open Report; inspect reason radio group; submit each of the five reason values on separate assets.
- Expected result: Exactly five choices; inappropriateContent, copyright, spam, brokenFile and other each persist.
- Actual result: All executable assertions completed successfully — owner_75dc4253-3c7: ACTIVE, confirmedViolations=0; author_e70b06ff-ea3: ACTIVE, confirmedViolations=0 (635 ms).
- Status: **PASS**.
- Evidence: [test source line 11](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US5-03 — Verify initial report status and date

- Related User Story: US-5.
- Test objective: Verify initial report status and date.
- Preconditions: Active reporter and published asset.
- Test steps: Read database clock; submit report in UI; read persisted report and database clock again.
- Expected result: Status open; createdAt matches persisted UTC creation time between the database-clock bounds.
- Actual result: All executable assertions completed successfully — owner_59a13f96-873: ACTIVE, confirmedViolations=0; author_9e5679fa-e16: ACTIVE, confirmedViolations=0 (597 ms).
- Status: **PASS**.
- Evidence: [test source line 24](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US5-04 — Verify success notification

- Related User Story: US-5.
- Test objective: Verify success notification.
- Preconditions: Active reporter and published asset.
- Test steps: Submit the report using the browser.
- Expected result: User sees Thanks, your report was sent.
- Actual result: All executable assertions completed successfully — owner_a791ca4d-3bd: ACTIVE, confirmedViolations=0; author_543748dc-dd9: ACTIVE, confirmedViolations=0 (598 ms).
- Status: **PASS**.
- Evidence: [test source line 35](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US5-05 — Verify administrator visibility

- Related User Story: US-5.
- Test objective: Verify administrator visibility.
- Preconditions: A report has been submitted in the browser.
- Test steps: Sign in as admin; open Reports; query open reports for the asset owner.
- Expected result: Correct report appears in the UI and API open list.
- Actual result: All executable assertions completed successfully — owner_19103433-c34: ACTIVE, confirmedViolations=0; author_10bbb2f6-2c5: ACTIVE, confirmedViolations=0 (887 ms).
- Status: **PASS**.
- Evidence: [test source line 39](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US5-06 — Prevent duplicate open reports

- Related User Story: US-5.
- Test objective: Prevent duplicate open reports.
- Preconditions: One open report by this author on this asset exists.
- Test steps: Send two concurrent duplicate API requests; reload asset and repeat report submission in UI; inspect rows.
- Expected result: Both API requests return 409; UI explains existing report; exactly one report row remains; violations unchanged.
- Actual result: All executable assertions completed successfully — owner_5349ae80-a72: ACTIVE, confirmedViolations=0; author_e1b4c27f-81e: ACTIVE, confirmedViolations=0 (910 ms).
- Status: **PASS**.
- Evidence: [test source line 47](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US5-07 — Refuse guest reporting

- Related User Story: US-5.
- Test objective: Refuse guest reporting.
- Preconditions: Published asset; fresh browser without cookies.
- Test steps: Click Report; send direct guest report POST; inspect rows.
- Expected result: UI redirects to login; API returns 401; no report is saved.
- Actual result: All executable assertions completed successfully — owner_a93e8ad5-183: ACTIVE, confirmedViolations=0; author_91035767-cfc: ACTIVE, confirmedViolations=0 (449 ms).
- Status: **PASS**.
- Evidence: [test source line 63](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US5-08 — Reject missing and invalid reasons

- Related User Story: US-5.
- Test objective: Reject missing and invalid reasons.
- Preconditions: Signed-in reporter and published asset.
- Test steps: Open Report without selecting reason; send absent, empty, null, unknown and array reason payloads.
- Expected result: Continue is disabled; all invalid POSTs return 400; no report row is created.
- Actual result: All executable assertions completed successfully — owner_5e0c379e-fb8: ACTIVE, confirmedViolations=0; author_f5411fdc-cac: ACTIVE, confirmedViolations=0 (486 ms).
- Status: **PASS**.
- Evidence: [test source line 73](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US5-09 — Cancel without saving

- Related User Story: US-5.
- Test objective: Cancel without saving.
- Preconditions: Signed-in reporter and published asset.
- Test steps: Open Report; select reason; Cancel; reload asset; inspect reports and owner.
- Expected result: Dialog closes; reporting stays available; no report exists; violations remain zero.
- Actual result: All executable assertions completed successfully — owner_7593c01a-666: ACTIVE, confirmedViolations=0; author_e607d360-d82: ACTIVE, confirmedViolations=0 (629 ms).
- Status: **PASS**.
- Evidence: [test source line 84](../../e2e/us5-reporting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-01 — Filter open reports

- Related User Story: US-6.
- Test objective: Filter open reports.
- Preconditions: One open report and another rejected report exist.
- Test steps: Open admin Reports with default filter.
- Expected result: Open filter is selected; open report visible; rejected report excluded.
- Actual result: All executable assertions completed successfully — owner_6d77034a-56d: ACTIVE, confirmedViolations=0; author_da1fd84c-c6d: ACTIVE, confirmedViolations=0 (532 ms).
- Status: **PASS**.
- Evidence: [test source line 4](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-02 — Display report facts

- Related User Story: US-6.
- Test objective: Display report facts.
- Preconditions: An open report exists.
- Test steps: Open report detail; inspect asset, owner, author, reason and date; compare API fields.
- Expected result: UI facts are populated and API facts match the original report.
- Actual result: All executable assertions completed successfully — owner_5f12ad06-89f: ACTIVE, confirmedViolations=0; author_b2d34d3a-452: ACTIVE, confirmedViolations=0 (510 ms).
- Status: **PASS**.
- Evidence: [test source line 12](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-03 — Accept through the browser

- Related User Story: US-6.
- Test objective: Accept through the browser.
- Preconditions: Admin and an open report.
- Test steps: Open Reports; follow report link; Accept report; confirm.
- Expected result: UI shows acceptance; accept action disappears; persisted status resolved.
- Actual result: All executable assertions completed successfully — owner_ae783a1d-be6: ACTIVE, confirmedViolations=1; author_c1791ec0-36b: ACTIVE, confirmedViolations=0 (631 ms).
- Status: **PASS**.
- Evidence: [test source line 21](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-04 — Persist resolved decision

- Related User Story: US-6.
- Test objective: Persist resolved decision.
- Preconditions: Admin and an open report.
- Test steps: Record current time; accept through UI; inspect report row.
- Expected result: Status resolved; decidedBy is admin; decidedAt falls within action time bounds.
- Actual result: All executable assertions completed successfully — owner_4d43e0dd-e87: ACTIVE, confirmedViolations=1; author_4818ff7a-3eb: ACTIVE, confirmedViolations=0 (647 ms).
- Status: **PASS**.
- Evidence: [test source line 27](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-05 — Audit report acceptance

- Related User Story: US-6.
- Test objective: Audit report acceptance.
- Preconditions: Admin and an open report.
- Test steps: Accept in UI; inspect community audit row and aggregated audit API.
- Expected result: Exactly one reportResolved entry identifies admin, report, object type, service and current date.
- Actual result: All executable assertions completed successfully — owner_143e9140-8ba: ACTIVE, confirmedViolations=1; author_b74ea873-a19: ACTIVE, confirmedViolations=0 (666 ms).
- Status: **PASS**.
- Evidence: [test source line 35](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-06 — Attribute a single owner violation

- Related User Story: US-6.
- Test objective: Attribute a single owner violation.
- Preconditions: Different owner and report author, both initially at zero.
- Test steps: Accept in UI; read both accounts and persisted violation row.
- Expected result: Owner becomes one; reporter remains zero; violation row connects report ID to owner ID.
- Actual result: All executable assertions completed successfully — owner_d0993dc2-d71: ACTIVE, confirmedViolations=1; author_5a0365a8-f51: ACTIVE, confirmedViolations=0 (715 ms).
- Status: **PASS**.
- Evidence: [test source line 42](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-07 — Preserve asset and owner after acceptance

- Related User Story: US-6.
- Test objective: Preserve asset and owner after acceptance.
- Preconditions: An open report and active owner.
- Test steps: Accept; reload owner; open asset as reporter; download file.
- Expected result: Owner remains ACTIVE with one violation; asset page and download remain available.
- Actual result: All executable assertions completed successfully — owner_0028063e-cd8: ACTIVE, confirmedViolations=1; author_fc7c7636-013: ACTIVE, confirmedViolations=0 (917 ms).
- Status: **PASS**.
- Evidence: [test source line 48](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-08 — Suspend on the fifth acceptance

- Related User Story: US-6.
- Test objective: Suspend on the fifth acceptance.
- Preconditions: Four genuine reports have been accepted against separate assets.
- Test steps: Verify ACTIVE at four; create fifth report; accept via UI; read owner, author and sessions.
- Expected result: Owner SUSPENDED with five; author unchanged; owner refresh sessions revoked.
- Actual result: All executable assertions completed successfully — owner_f97070b8-ab5: SUSPENDED, confirmedViolations=5; author_bf5594f1-488: ACTIVE, confirmedViolations=0 (846 ms).
- Status: **PASS**.
- Evidence: [test source line 55](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-09 — Do not count resolved report twice

- Related User Story: US-6.
- Test objective: Do not count resolved report twice.
- Preconditions: Report has already been accepted.
- Test steps: Snapshot report; send another accept POST; inspect report, owner and audit.
- Expected result: 409; report unchanged; exactly one violation and one audit decision.
- Actual result: All executable assertions completed successfully — owner_4d5843d3-be2: ACTIVE, confirmedViolations=1; author_17ba84cc-758: ACTIVE, confirmedViolations=0 (283 ms).
- Status: **PASS**.
- Evidence: [test source line 63](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-10 — Enforce admin-only acceptance

- Related User Story: US-6.
- Test objective: Enforce admin-only acceptance.
- Preconditions: Ordinary reporter and an open report.
- Test steps: Navigate to admin detail as user; send direct accept POST.
- Expected result: No accept control; 403; report stays open; no violation.
- Actual result: All executable assertions completed successfully — owner_9c1a7910-f04: ACTIVE, confirmedViolations=0; author_ad9525a1-26d: ACTIVE, confirmedViolations=0 (445 ms).
- Status: **PASS**.
- Evidence: [test source line 70](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-11 — Delete asset as a separate admin action

- Related User Story: US-6.
- Test objective: Delete asset as a separate admin action.
- Preconditions: Report is accepted and asset still exists.
- Test steps: Confirm asset still available; use Delete asset and its confirmation; inspect audit and history.
- Expected result: Asset deletion is separate; assetDeleted audit entry exists; resolved report remains.
- Actual result: All executable assertions completed successfully — owner_48816b94-7a3: ACTIVE, confirmedViolations=1; author_3805bb31-08e: ACTIVE, confirmedViolations=0 (818 ms).
- Status: **PASS**.
- Evidence: [test source line 77](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-12 — Apply asset deletion rules

- Related User Story: US-6.
- Test objective: Apply asset deletion rules.
- Preconditions: Accepted report; asset file/preview; review; foreign collection link; rejected and open reports.
- Test steps: Capture storage keys; delete asset via UI; inspect APIs, catalog/community rows and S3 objects.
- Expected result: Asset/files/preview/reviews/links/open/rejected reports removed; collection and resolved history survive; assetId becomes null.
- Actual result: All executable assertions completed successfully — owner_a0ac3593-5d1: ACTIVE, confirmedViolations=1; author_868c569f-f60: ACTIVE, confirmedViolations=0 (649 ms).
- Status: **PASS**.
- Evidence: [test source line 83](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-13 — Remove public access after deletion

- Related User Story: US-6.
- Test objective: Remove public access after deletion.
- Preconditions: Accepted report and its existing asset.
- Test steps: Delete via UI; open catalogue and deleted detail; query name search and download.
- Expected result: Asset absent from catalogue/search; detail shows Asset not found; download 404.
- Actual result: All executable assertions completed successfully — owner_ca45db49-1ee: ACTIVE, confirmedViolations=1; author_f49d419f-d71: ACTIVE, confirmedViolations=0 (880 ms).
- Status: **PASS**.
- Evidence: [test source line 87](../../e2e/us6-accepting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US6-14 — Preserve asset when related deletion fails (supplemental)

- Related User Story: US-6.
- Test objective: Preserve asset when related deletion fails (supplemental).
- Preconditions: Accepted report, review and asset files; latest BM US-3 A4 applies to admin asset deletion.
- Test steps: Install targeted review DELETE trigger raising an exception; delete asset via UI; inspect response, asset row, related data and objects; remove trigger in finally.
- Expected result: Error shown; no success; asset and files remain available because related data deletion failed.
- Actual result: DELETE 502; following asset GET 404; no catalog row; file and preview absent; review retained. Expected asset GET 200.
- Status: **FAIL**.
- Evidence: [test source line 5](../../e2e/moderation-failure.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html), [screenshot](../../test-results/moderation-failure-TC-US6--e3565-t-retain-the-reported-asset/test-failed-1.png), [error-context](../../test-results/moderation-failure-TC-US6--e3565-t-retain-the-reported-asset/error-context.md), [trace](../../test-results/moderation-failure-TC-US6--e3565-t-retain-the-reported-asset/trace.zip).
- Related defect: DEF-US6-001.

### TC-US7-01 — Open report for denial

- Related User Story: US-7.
- Test objective: Open report for denial.
- Preconditions: Admin and an open report.
- Test steps: Open Reports and follow the asset report link.
- Expected result: Deny action visible; persisted status still open.
- Actual result: All executable assertions completed successfully — owner_b7f7d759-dca: ACTIVE, confirmedViolations=0; author_490a7cd3-4d6: ACTIVE, confirmedViolations=0 (547 ms).
- Status: **PASS**.
- Evidence: [test source line 4](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-02 — Deny through the browser

- Related User Story: US-7.
- Test objective: Deny through the browser.
- Preconditions: Admin and an open report.
- Test steps: Click Deny report and confirm.
- Expected result: Rejection confirmation; persisted report rejected.
- Actual result: All executable assertions completed successfully — owner_9846356d-4f4: ACTIVE, confirmedViolations=0; author_ff2a1591-aef: ACTIVE, confirmedViolations=0 (639 ms).
- Status: **PASS**.
- Evidence: [test source line 11](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-03 — Persist rejected decision

- Related User Story: US-7.
- Test objective: Persist rejected decision.
- Preconditions: Admin and an open report.
- Test steps: Record action time; deny via UI; inspect report row.
- Expected result: Status rejected; correct admin and decision date.
- Actual result: All executable assertions completed successfully — owner_9b15799a-f68: ACTIVE, confirmedViolations=0; author_bc3b684b-97e: ACTIVE, confirmedViolations=0 (647 ms).
- Status: **PASS**.
- Evidence: [test source line 15](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-04 — Audit rejection

- Related User Story: US-7.
- Test objective: Audit rejection.
- Preconditions: Admin and an open report.
- Test steps: Deny via UI; inspect audit table and aggregated audit API.
- Expected result: Exactly one reportRejected decision with the correct actor and report.
- Actual result: All executable assertions completed successfully — owner_d6ef49b2-ec5: ACTIVE, confirmedViolations=0; author_0feeeeae-ef5: ACTIVE, confirmedViolations=0 (649 ms).
- Status: **PASS**.
- Evidence: [test source line 21](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-05 — Move report between filters

- Related User Story: US-7.
- Test objective: Move report between filters.
- Preconditions: Admin and an open report.
- Test steps: Deny via UI; inspect default open list; choose Rejected filter.
- Expected result: Absent from open list and present under rejected with correct report link.
- Actual result: All executable assertions completed successfully — owner_94fdb786-413: ACTIVE, confirmedViolations=0; author_c31c779e-b83: ACTIVE, confirmedViolations=0 (698 ms).
- Status: **PASS**.
- Evidence: [test source line 26](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-06 — Keep the rejected asset public

- Related User Story: US-7.
- Test objective: Keep the rejected asset public.
- Preconditions: Admin and an open report.
- Test steps: Deny; view detail as guest; query catalogue and download.
- Expected result: Asset detail, catalogue entry and download remain accessible.
- Actual result: All executable assertions completed successfully — owner_a8624661-a0d: ACTIVE, confirmedViolations=0; author_6a080c0c-858: ACTIVE, confirmedViolations=0 (880 ms).
- Status: **PASS**.
- Evidence: [test source line 32](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-07 — Preserve owner account

- Related User Story: US-7.
- Test objective: Preserve owner account.
- Preconditions: Owner account snapshot before denial.
- Test steps: Deny report via UI; read owner again.
- Expected result: All returned account fields match the snapshot.
- Actual result: All executable assertions completed successfully — owner_1276c1a8-cf5: ACTIVE, confirmedViolations=0; author_3c529e7b-d33: ACTIVE, confirmedViolations=0 (635 ms).
- Status: **PASS**.
- Evidence: [test source line 39](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-08 — Do not add violations on denial

- Related User Story: US-7.
- Test objective: Do not add violations on denial.
- Preconditions: Owner and reporter initially have zero violations.
- Test steps: Deny; inspect both counters, violation rows and reportResolved audit rows.
- Expected result: Both counters zero; no violation or acceptance audit entry.
- Actual result: All executable assertions completed successfully — owner_efb9125a-0d5: ACTIVE, confirmedViolations=0; author_9bc38fb8-0d4: ACTIVE, confirmedViolations=0 (649 ms).
- Status: **PASS**.
- Evidence: [test source line 43](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-09 — Prevent reopening and accepting rejected report

- Related User Story: US-7.
- Test objective: Prevent reopening and accepting rejected report.
- Preconditions: Report already rejected.
- Test steps: Send accept and deny POSTs; unsupported PATCH to open; inspect UI controls and persisted snapshot.
- Expected result: 409 for closed decisions; PATCH 404; no decision/reopen controls; report and count unchanged.
- Actual result: All executable assertions completed successfully — owner_1f488d35-cd9: ACTIVE, confirmedViolations=0; author_816d413a-e59: ACTIVE, confirmedViolations=0 (544 ms).
- Status: **PASS**.
- Evidence: [test source line 49](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US7-10 — Enforce admin-only rejection

- Related User Story: US-7.
- Test objective: Enforce admin-only rejection.
- Preconditions: Ordinary user and an open report.
- Test steps: Visit admin detail as user; send direct deny POST.
- Expected result: No deny control; API 403; report remains open; owner violations zero.
- Actual result: All executable assertions completed successfully — owner_bcd43c6f-d14: ACTIVE, confirmedViolations=0; author_beac4768-6bf: ACTIVE, confirmedViolations=0 (462 ms).
- Status: **PASS**.
- Evidence: [test source line 59](../../e2e/us7-denying.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-01 — Remain active at four violations

- Related User Story: US-8.
- Test objective: Remain active at four violations.
- Preconditions: Active owner and reporter.
- Test steps: Publish four assets; report each; admin accepts each; inspect counter after every decision.
- Expected result: Counter progresses 1–4; owner stays ACTIVE with suspendedAt null.
- Actual result: All executable assertions completed successfully — owner_c5ade84e-b3c: ACTIVE, confirmedViolations=4; author_c4bbc0e6-f50: ACTIVE, confirmedViolations=0 (382 ms).
- Status: **PASS**.
- Evidence: [test source line 5](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-02 — Suspend at five violations

- Related User Story: US-8.
- Test objective: Suspend at five violations.
- Preconditions: Active owner and reporter.
- Test steps: Publish/report/accept five assets; inspect each transition.
- Expected result: Counter progresses exactly; fifth acceptance changes status to SUSPENDED with suspendedAt populated.
- Actual result: All executable assertions completed successfully — owner_49c820be-9f5: SUSPENDED, confirmedViolations=5; author_6f9fc493-098: ACTIVE, confirmedViolations=0 (397 ms).
- Status: **PASS**.
- Evidence: [test source line 8](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-03 — Block suspended publication

- Related User Story: US-8.
- Test objective: Block suspended publication.
- Preconditions: Five genuine accepted reports; owner browser retains its pre-suspension cookie.
- Test steps: Send multipart asset POST; open New asset; inspect publish control and owner asset rows.
- Expected result: API 403; suspension message; Publish disabled; no new asset row.
- Actual result: All executable assertions completed successfully — owner_75c695c9-28c: SUSPENDED, confirmedViolations=5; author_e575933b-628: ACTIVE, confirmedViolations=0 (663 ms).
- Status: **PASS**.
- Evidence: [test source line 12](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-04 — List suspended users

- Related User Story: US-8.
- Test objective: List suspended users.
- Preconditions: Owner suspended through five accepted reports.
- Test steps: Open admin Suspended users.
- Expected result: Suspended users heading and owner link visible.
- Actual result: All executable assertions completed successfully — owner_ecc64d4e-f11: SUSPENDED, confirmedViolations=5; author_ab72a9b1-f23: ACTIVE, confirmedViolations=0 (684 ms).
- Status: **PASS**.
- Evidence: [test source line 22](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-05 — Show suspended account fields

- Related User Story: US-8.
- Test objective: Show suspended account fields.
- Preconditions: Owner suspended through five accepted reports.
- Test steps: Open suspended list; inspect owner row.
- Expected result: Cells show username, suspended and 5.
- Actual result: All executable assertions completed successfully — owner_fdf77369-d03: SUSPENDED, confirmedViolations=5; author_17520f9a-c28: ACTIVE, confirmedViolations=0 (697 ms).
- Status: **PASS**.
- Evidence: [test source line 27](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-06 — Review violation history

- Related User Story: US-8.
- Test objective: Review violation history.
- Preconditions: Five resolved reports and their assets belong to owner.
- Test steps: Open suspended list; click owner profile; inspect history table; query owner-filtered resolved reports.
- Expected result: Profile correct; five history rows show all assets; API returns the same five report IDs.
- Actual result: All executable assertions completed successfully — owner_3ab32dc6-a10: SUSPENDED, confirmedViolations=5; author_e26dde75-67e: ACTIVE, confirmedViolations=0 (736 ms).
- Status: **PASS**.
- Evidence: [test source line 32](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-07 — Confirm permanent deletion

- Related User Story: US-8.
- Test objective: Confirm permanent deletion.
- Preconditions: Suspended owner.
- Test steps: Open profile; click Delete account without confirming.
- Expected result: Delete this account? alert dialog warns about permanence; account remains suspended.
- Actual result: All executable assertions completed successfully — owner_cb4b90b3-ae6: SUSPENDED, confirmedViolations=5; author_d7404890-3b8: ACTIVE, confirmedViolations=0 (699 ms).
- Status: **PASS**.
- Evidence: [test source line 41](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-08 — Cancel permanent deletion

- Related User Story: US-8.
- Test objective: Cancel permanent deletion.
- Preconditions: Suspended owner account snapshot.
- Test steps: Open deletion dialog; Cancel; read account and deletion audit.
- Expected result: Dialog closes; snapshot unchanged; no userDeleted audit row.
- Actual result: All executable assertions completed successfully — owner_662ae866-765: SUSPENDED, confirmedViolations=5; author_afea4d53-f1c: ACTIVE, confirmedViolations=0 (796 ms).
- Status: **PASS**.
- Evidence: [test source line 47](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-09 — Permanently remove account

- Related User Story: US-8.
- Test objective: Permanently remove account.
- Preconditions: Suspended owner.
- Test steps: Confirm deletion in browser; inspect identity account/sessions/violations and missing profile.
- Expected result: Account permanently absent; session/violation rows gone; userDeleted audit exists; profile reports not found.
- Actual result: All executable assertions completed successfully — author_89b7681d-e19: ACTIVE, confirmedViolations=0; owner account/sessions/violations absent; login 401; deletion audit verified (928 ms).
- Status: **PASS**.
- Evidence: [test source line 52](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-10 — Apply documented user deletion rules

- Related User Story: US-8.
- Test objective: Apply documented user deletion rules.
- Preconditions: Owner review/collection and open/rejected/resolved reports on a foreign asset; five owned assets and five resolved reports; related review/foreign collection/open/rejected reports.
- Test steps: Capture all owner object keys; delete through UI; inspect all three databases, public APIs and S3 objects.
- Expected result: Owned assets/files and user-owned reviews/collections/open reports removed; owner sessions/violations removed; decided authored reports, resolved owner history, foreign asset and foreign collection survive.
- Actual result: All executable assertions completed successfully — author_dafe8769-42c: ACTIVE, confirmedViolations=0; unrelated_26709ad3-108: ACTIVE, confirmedViolations=1; owner account/sessions/violations absent; login 401; deletion audit verified (1201 ms).
- Status: **PASS**.
- Evidence: [test source line 57](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-11 — Confirm success to administrator

- Related User Story: US-8.
- Test objective: Confirm success to administrator.
- Preconditions: Suspended owner.
- Test steps: Confirm browser deletion; inspect notice and stored absence.
- Expected result: Administrator sees username was deleted; actual account deletion and audit verified.
- Actual result: All executable assertions completed successfully — author_2afd95d7-834: ACTIVE, confirmedViolations=0; owner account/sessions/violations absent; login 401; deletion audit verified (835 ms).
- Status: **PASS**.
- Evidence: [test source line 66](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-12 — Prevent use of deleted account

- Related User Story: US-8.
- Test objective: Prevent use of deleted account.
- Preconditions: Suspended owner is deleted.
- Test steps: Inspect suspended and active lists; read account; attempt API login and fresh browser login.
- Expected result: Account absent from lists; account GET 404; API and UI login 401; login error visible.
- Actual result: All executable assertions completed successfully — author_f6dc245a-ef7: ACTIVE, confirmedViolations=0; owner account/sessions/violations absent; login 401; deletion audit verified (1184 ms).
- Status: **PASS**.
- Evidence: [test source line 71](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-13 — Refuse deletion of active account

- Related User Story: US-8.
- Test objective: Refuse deletion of active account.
- Preconditions: Four genuine accepted reports; owner still ACTIVE.
- Test steps: Open admin profile; send direct DELETE; compare account.
- Expected result: Delete account action unavailable; API 409; account unchanged.
- Actual result: All executable assertions completed successfully — owner_f107382f-d49: ACTIVE, confirmedViolations=4; author_c3f11617-552: ACTIVE, confirmedViolations=0 (695 ms).
- Status: **PASS**.
- Evidence: [test source line 84](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-14 — Refuse another user deleting account

- Related User Story: US-8.
- Test objective: Refuse another user deleting account.
- Preconditions: Suspended owner; ordinary reporter signed in.
- Test steps: Visit admin user profile as reporter; direct DELETE.
- Expected result: No delete action; API 403; suspended account unchanged.
- Actual result: All executable assertions completed successfully — owner_3aec4130-380: SUSPENDED, confirmedViolations=5; author_a36ef3b2-316: ACTIVE, confirmedViolations=0 (662 ms).
- Status: **PASS**.
- Evidence: [test source line 90](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-15 — Handle nonexistent account

- Related User Story: US-8.
- Test objective: Handle nonexistent account.
- Preconditions: Admin; random UUID and a genuinely deleted suspended account.
- Test steps: DELETE unknown UUID; delete suspended fixture; repeat DELETE; open unknown profile.
- Expected result: 404 with clear error; deletion audit not duplicated; UI Account not found.
- Actual result: All executable assertions completed successfully — author_e7c15e3f-780: ACTIVE, confirmedViolations=0 (717 ms).
- Status: **PASS**.
- Evidence: [test source line 96](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### TC-US8-16 — Retain account on related-data failure

- Related User Story: US-8.
- Test objective: Retain account on related-data failure.
- Preconditions: User-owned review on foreign asset; five genuine accepted reports; suspended owner.
- Test steps: Install targeted PostgreSQL review DELETE trigger; confirm account deletion in UI; inspect error, account, assets and audit; remove trigger in finally; retry deletion.
- Expected result: 502/503; visible error and no success; account unchanged/SUSPENDED; related transaction rolled back; assets retained; no userDeleted; normal retry succeeds.
- Actual result: All executable assertions completed successfully — author_181008e0-955: ACTIVE, confirmedViolations=0; unrelated_977348e1-821: ACTIVE, confirmedViolations=1; owner account/sessions/violations absent; login 401; deletion audit verified; injected DELETE failed with 502; suspended account retained; retry succeeded (1300 ms).
- Status: **PASS**.
- Evidence: [test source line 106](../../e2e/us8-deleting.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### E2E-01 — Report and remove asset

- Related User Story: US-5, US-6.
- Test objective: Report and remove asset.
- Preconditions: Active owner, different reporter and admin with real browser sessions.
- Test steps: Owner publishes via UI; reporter submits via UI; admin opens/accepts via UI; verify owner counter and continued public access; seed related test content through API; admin separately deletes via UI; verify all deletion rules and audit history.
- Expected result: One owner violation, no reporter violation; deletion happens only after separate action; objects and related data removed; resolved report and audit retained.
- Actual result: All executable assertions completed successfully — owner_68a91dcd-c0a: ACTIVE, confirmedViolations=1; author_c27eb6e7-13e: ACTIVE, confirmedViolations=0 (2836 ms).
- Status: **PASS**.
- Evidence: [test source line 3](../../e2e/moderation-workflows.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### E2E-02 — Report and reject

- Related User Story: US-5, US-7.
- Test objective: Report and reject.
- Preconditions: Active owner, reporter and admin with real browser sessions.
- Test steps: Owner publishes via UI; reporter submits via UI; admin opens/denies via UI; inspect rejected filter, persisted status, owner, catalogue and download.
- Expected result: Rejected report and audit; owner account/count unchanged; asset stays public.
- Actual result: All executable assertions completed successfully — owner_458008b6-8f6: ACTIVE, confirmedViolations=0; author_a559de75-e66: ACTIVE, confirmedViolations=0 (2134 ms).
- Status: **PASS**.
- Evidence: [test source line 20](../../e2e/moderation-workflows.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.

### E2E-03 — Repeated violations, suspension and account deletion

- Related User Story: US-5, US-6, US-8.
- Test objective: Repeated violations, suspension and account deletion.
- Preconditions: Active owner and reporter; admin; unrelated user/content controls.
- Test steps: Owner publishes five assets via UI; reporter reports each via UI; admin opens/accepts each via UI; verify each counter and 4/5 boundary; verify publication refusal; open suspended list/profile and five-entry history; cancel deletion; verify suspension; confirm deletion; inspect content, sessions, objects and retained moderation history.
- Expected result: Exact counter 1–5 on owner; suspension only at five; publication 403; cancellation preserves account; final deletion follows documented rules; five resolved reports and audits survive.
- Actual result: All executable assertions completed successfully — author_436edbf9-3d2: ACTIVE, confirmedViolations=0; unrelated_66f127f1-c8e: ACTIVE, confirmedViolations=1; owner account/sessions/violations absent; login 401; deletion audit verified (6329 ms).
- Status: **PASS**.
- Evidence: [test source line 34](../../e2e/moderation-workflows.spec.ts), [persisted evidence](acceptance-execution-us5-us8.json), [local HTML report](../../playwright-report/index.html).
- Related defect: None identified.
