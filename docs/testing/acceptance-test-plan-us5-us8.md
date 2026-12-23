# Acceptance test plan — US-5 to US-8

## Testing objective

Validate Sprint S3 MUST HAVE moderation acceptance criteria end to end without changing application business logic. Cover all 48 requested individual cases and all three business journeys, plus TC-US6-14 for the related-data failure requirement found in the latest Business Model.

## Requirements and analysis

Primary source: **BPMI FT Business Model — Tým 1, exported 20 December 2026 11:58, 47 pages**. Local source archive: `Projektovy management/sp3week2/BPMI FT Business Model - Tým 1.pdf` (filename uses a decomposed accent). SHA-256: `04caaf843727e6e28bdd7c6c8c424a84d259d0d572e34433f72f6723bc7d06e0`. The PDF was read locally; it is not copied into Git. [Original business document](https://uuapp.plus4u.net/uu-managementkit-maing02/38744216cb324edca986789798259ba9/document?oid=6abb7b0c28078481aebce621&pageOid=6abb7b14128fd3cc6abb44b4).

| Requirement | Primary source |
| --- | --- |
| Asset deletion, including preview and related data failure behavior | US-3, pp.11–12 |
| Reporting, open state, current date, notification and admin visibility | US-5, pp.18–21 |
| Owner receives a violation, fifth suspends, asset deletion is separate | US-6, pp.21–24 |
| Rejection, audit and preservation of asset/owner | US-7, pp.24–27 |
| Suspension list/history; confirmation/cancellation; missing account; deletion error | US-8, pp.27–31 |
| Suspended publication refusal | US-1 alternative 1, p.3 |

Older local exports were also read: `sp3week1` (13 December 2026, 44 pages, SHA-256 `26137edb51586d829ad624719c0d8c0dd9169a37914fb304b71477f1d45fb207`) and `sp2week2` (44 pages, SHA-256 `20bc77a1fba53865ff423d2d7fc282f0f5d9a606c7de920534b1a0cefa261646`). After excluding export headers/page breaks, their extracted US-5–US-8 requirements agree with the latest export. No contradictory rule was found in those sections. The latest export adds US-11.1 collection removal outside this ticket. Some PDF table text is clipped; image-only wireframe wording is not used as a new business rule.

Secondary sources: root README (API, report flow, audit and user/content deletion rules), service Prisma schemas/migrations, current frontend/backend, existing test READMEs and the ticket's detailed cases. No AGENTS.md was found in the repository or its ancestor directories. The existing US-4 report concerns API tests with datastore doubles, not real E2E evidence.

Current implementation already includes report creation/duplicate handling, admin lists/details, accept/deny, resolved/rejected audit, per-report owner violations and five-count suspension, account listing/deletion and content cleanup. No implementation was rewritten for these tests.

## Scope

In scope: guest/user/admin browser actions; real login cookies; Vite proxy; identity, catalog and community HTTP calls; PostgreSQL persistence, constraints and transactions; S3-compatible file/preview transfers and removal; permission enforcement by backend; exact owner attribution; moderation history; controlled real database failures. The main business transitions use UI and frontend requests, not status updates or mocks. Individual-case setup may publish/create/decide fixtures through the real public API.

Out of scope: AWS deployment/IAM, production databases/files/accounts, Caddy/TLS, mail delivery, multi-browser certification, load/security testing, changes to application business logic. Root dependency audit findings are recorded separately from functional acceptance; dependencies are not automatically upgraded.

## Test environment

Node 24; npm workspaces; Express 5; Prisma 7; PostgreSQL 17 in a dedicated Docker Compose project; React 19/Vite 8 frontend; Playwright Chromium. Root Vitest/Node tests are retained for regressions. There was no existing browser E2E framework, so Playwright was added.

| Component | Isolated location |
| --- | --- |
| Browser and Vite frontend | `http://127.0.0.1:15179` |
| Identity/catalog/community | `127.0.0.1:15171/15172/15173` |
| PostgreSQL | `127.0.0.1:15439`, databases `acceptance_identity`, `acceptance_catalog`, `acceptance_community` |
| S3-compatible server | S3rver on `127.0.0.1:19009`, bucket `acceptance-us5-us8`, files under ignored `.e2e/storage` |
| Docker project | `assetstore-acceptance-us5-us8`, dedicated volume `acceptance-db` |

The launcher uses fixed local URLs and an environment allowlist. It resets only the three hard-coded acceptance databases, applies actual migrations, generates a fresh local JWT key pair and bootstraps a test admin. It never uses root/service `.env` database addresses, AWS profiles or production buckets. Mailer URL/key are explicitly empty. MinIO images could not be pulled from Docker Hub/Quay in this environment; S3rver supplies real local HTTP storage for AWS SDK calls. This emulates S3, not AWS IAM or availability guarantees.

## Preconditions and test data

Start Docker Desktop. Install locked root and frontend dependencies and the Playwright Chromium browser. Required local ports must be free. Do not run two acceptance suites simultaneously: each launcher resets the same dedicated databases. The launcher rejects an already running frontend through Playwright reuseExistingServer=false and uses Vite strictPort.

Each test registers new uniquely named owner and author accounts using the real public API; further unrelated users are added where needed. Admin role bootstrap is the only direct role write. All scenario reports and status transitions use actual controllers and inter-service HTTP; suspended fixture users accumulate five accepted reports rather than a database status assignment. Guest sessions have independent browser contexts. Fixture files are tiny valid PNG assets/previews. Related-data tests create reviews, collections/links, open/rejected reports and retained resolved reports. Owner deletion also covers a user-authored review/collection and decided/open reports on an unrelated user's asset.

Repeat runs recreate the dedicated databases. UUID fixture names prevent conflicts within a run. Browser contexts close after every test. Failure triggers are fixture-scoped and removed in finally; a new environment also recreates the affected database. Both controlled failures run with a single worker. UTC timestamp-without-time-zone columns are parsed explicitly as UTC to agree with Prisma, regardless of the developer's local timezone.

## Acceptance criteria and documented deletion rules

All requested tests must execute and pass; no acceptance tests are skipped or marked expected-failure. A genuine failure remains an ordinary red test with evidence. A failed implementation requirement gives NOT ACCEPTED; an unavailable prerequisite gives BLOCKED. Pass rate is PASS / (PASS + FAIL), and blocked/not-run are reported separately.

Report creation adds no violation and removes no content. Acceptance adds exactly one violation to the asset owner, never the reporter; repeated closed decisions are refused. Four violations leave the user active; five suspend. Denial changes neither owner nor asset. Admin-only operations must be enforced on direct API calls as well as browser controls.

Asset deletion removes file, preview, reviews, open/rejected reports and collection links; collections and resolved reports survive. Resolved reports retain asset name/owner/decision/audit while assetId becomes null (BM US-3/US-6; README).

The Business Model delegates user-associated content to approved deletion rules rather than enumerating every entity. The documented executable project contract is the root README `DELETE /api/users/:id` and internal cleanup routes: delete owned assets/files/previews, own reviews/collections/open authored reports, asset reviews/links/open/rejected reports, account/sessions/violation rows; preserve decided authored reports, resolved moderation history and audit, unrelated assets and other users' collections. These are existing documented rules, not newly invented rules. Partial content cleanup across services is not documented as globally transactional; US-8 A3 specifically guarantees the account remains suspended and an error is shown.

Open questions for the team: confirm that the README's detailed user-content policy is the formally approved policy referenced by BM US-8; define retention/anonymization periods for audit and decided reports containing deleted-user IDs; clarify whether US-8 A3 includes an object-storage deletion failure (README/internal catalog currently logs file-removal failures and proceeds). These uncertainties are not resolved by inventing cascade behavior.

Reason labels use the current UI's semantic equivalents: Inappropriate content; Copyright infringement; Spam or misleading; Broken or harmful file; Something else. The five API values map respectively to the ticket's Inappropriate content, Copyright, Spam, Broken file, Other. Exact label wording is documented rather than treated as an additional unspecified rule.

## Execution and artifacts

From the repository root:

```bash
npm ci
npm ci --prefix frontend
npx playwright install chromium
npm run e2e:typecheck
npm run e2e
npm run e2e:report
```

`npm run e2e` starts the dedicated PostgreSQL container, applies migrations and starts all local application services/frontend/S3rver automatically. For interactive inspection, run `npm run e2e:serve` instead; it stays foreground until Ctrl-C. Runtime administrator credentials are generated in ignored `.e2e/runtime.json`; never copy them into Git or a shared report. Use a separate terminal for browser exploration. Do not start e2e while this inspection server is running.

Single case: `npm run e2e -- --grep TC-US8-16`. Primary requested cases only: `npm run e2e -- --grep-invert TC-US6-14`. The normal full command deliberately includes supplemental TC-US6-14 and remains failing while its defect exists.

HTML report: `npm run e2e:report` (opens `playwright-report/index.html`). JSON: `.e2e/results.json`. Failures retain `test-results/**/trace.zip`, screenshots and browser HTTP log attachments; `npx playwright show-trace <path-to-trace.zip>` opens a trace. Per-test persisted-state attachments record inspected accounts, reports, audit and deletion outcomes. Service logs are `.e2e/{identity,catalog,community,frontend}.log`. Artifacts and generated credentials are ignored in Git; the committed execution summary is deliberately small and excludes tokens/passwords.

Stop foreground servers with Ctrl-C. Remove only the acceptance database volume/container with `npm run e2e:down`. Ignored `.e2e/storage` and run artifacts remain for inspection; they can be removed after evidence is saved. No production service is stopped by these commands.

Regression/build commands:

```bash
npm test
npm run typecheck
npm run build
npm run lint --prefix frontend -- --deny-warnings
npm run build --prefix frontend
npm run typecheck:tests -w @assetstore/catalog
git diff --check
```

## Requirements traceability matrix

| Test case | User Story | Objective | Executable source |
| --- | --- | --- | --- |
| TC-US5-01 | US-5 | Register an asset report | [e2e/us5-reporting.spec.ts:4](../../e2e/us5-reporting.spec.ts#L4) |
| TC-US5-02 | US-5 | Verify permitted reasons | [e2e/us5-reporting.spec.ts:11](../../e2e/us5-reporting.spec.ts#L11) |
| TC-US5-03 | US-5 | Verify initial report status and date | [e2e/us5-reporting.spec.ts:24](../../e2e/us5-reporting.spec.ts#L24) |
| TC-US5-04 | US-5 | Verify success notification | [e2e/us5-reporting.spec.ts:35](../../e2e/us5-reporting.spec.ts#L35) |
| TC-US5-05 | US-5 | Verify administrator visibility | [e2e/us5-reporting.spec.ts:39](../../e2e/us5-reporting.spec.ts#L39) |
| TC-US5-06 | US-5 | Prevent duplicate open reports | [e2e/us5-reporting.spec.ts:47](../../e2e/us5-reporting.spec.ts#L47) |
| TC-US5-07 | US-5 | Refuse guest reporting | [e2e/us5-reporting.spec.ts:63](../../e2e/us5-reporting.spec.ts#L63) |
| TC-US5-08 | US-5 | Reject missing and invalid reasons | [e2e/us5-reporting.spec.ts:73](../../e2e/us5-reporting.spec.ts#L73) |
| TC-US5-09 | US-5 | Cancel without saving | [e2e/us5-reporting.spec.ts:84](../../e2e/us5-reporting.spec.ts#L84) |
| TC-US6-01 | US-6 | Filter open reports | [e2e/us6-accepting.spec.ts:4](../../e2e/us6-accepting.spec.ts#L4) |
| TC-US6-02 | US-6 | Display report facts | [e2e/us6-accepting.spec.ts:12](../../e2e/us6-accepting.spec.ts#L12) |
| TC-US6-03 | US-6 | Accept through the browser | [e2e/us6-accepting.spec.ts:21](../../e2e/us6-accepting.spec.ts#L21) |
| TC-US6-04 | US-6 | Persist resolved decision | [e2e/us6-accepting.spec.ts:27](../../e2e/us6-accepting.spec.ts#L27) |
| TC-US6-05 | US-6 | Audit report acceptance | [e2e/us6-accepting.spec.ts:35](../../e2e/us6-accepting.spec.ts#L35) |
| TC-US6-06 | US-6 | Attribute a single owner violation | [e2e/us6-accepting.spec.ts:42](../../e2e/us6-accepting.spec.ts#L42) |
| TC-US6-07 | US-6 | Preserve asset and owner after acceptance | [e2e/us6-accepting.spec.ts:48](../../e2e/us6-accepting.spec.ts#L48) |
| TC-US6-08 | US-6 | Suspend on the fifth acceptance | [e2e/us6-accepting.spec.ts:55](../../e2e/us6-accepting.spec.ts#L55) |
| TC-US6-09 | US-6 | Do not count resolved report twice | [e2e/us6-accepting.spec.ts:63](../../e2e/us6-accepting.spec.ts#L63) |
| TC-US6-10 | US-6 | Enforce admin-only acceptance | [e2e/us6-accepting.spec.ts:70](../../e2e/us6-accepting.spec.ts#L70) |
| TC-US6-11 | US-6 | Delete asset as a separate admin action | [e2e/us6-accepting.spec.ts:77](../../e2e/us6-accepting.spec.ts#L77) |
| TC-US6-12 | US-6 | Apply asset deletion rules | [e2e/us6-accepting.spec.ts:83](../../e2e/us6-accepting.spec.ts#L83) |
| TC-US6-13 | US-6 | Remove public access after deletion | [e2e/us6-accepting.spec.ts:87](../../e2e/us6-accepting.spec.ts#L87) |
| TC-US6-14 | US-6 | Preserve asset when related deletion fails (supplemental) | [e2e/moderation-failure.spec.ts:5](../../e2e/moderation-failure.spec.ts#L5) |
| TC-US7-01 | US-7 | Open report for denial | [e2e/us7-denying.spec.ts:4](../../e2e/us7-denying.spec.ts#L4) |
| TC-US7-02 | US-7 | Deny through the browser | [e2e/us7-denying.spec.ts:11](../../e2e/us7-denying.spec.ts#L11) |
| TC-US7-03 | US-7 | Persist rejected decision | [e2e/us7-denying.spec.ts:15](../../e2e/us7-denying.spec.ts#L15) |
| TC-US7-04 | US-7 | Audit rejection | [e2e/us7-denying.spec.ts:21](../../e2e/us7-denying.spec.ts#L21) |
| TC-US7-05 | US-7 | Move report between filters | [e2e/us7-denying.spec.ts:26](../../e2e/us7-denying.spec.ts#L26) |
| TC-US7-06 | US-7 | Keep the rejected asset public | [e2e/us7-denying.spec.ts:32](../../e2e/us7-denying.spec.ts#L32) |
| TC-US7-07 | US-7 | Preserve owner account | [e2e/us7-denying.spec.ts:39](../../e2e/us7-denying.spec.ts#L39) |
| TC-US7-08 | US-7 | Do not add violations on denial | [e2e/us7-denying.spec.ts:43](../../e2e/us7-denying.spec.ts#L43) |
| TC-US7-09 | US-7 | Prevent reopening and accepting rejected report | [e2e/us7-denying.spec.ts:49](../../e2e/us7-denying.spec.ts#L49) |
| TC-US7-10 | US-7 | Enforce admin-only rejection | [e2e/us7-denying.spec.ts:59](../../e2e/us7-denying.spec.ts#L59) |
| TC-US8-01 | US-8 | Remain active at four violations | [e2e/us8-deleting.spec.ts:5](../../e2e/us8-deleting.spec.ts#L5) |
| TC-US8-02 | US-8 | Suspend at five violations | [e2e/us8-deleting.spec.ts:8](../../e2e/us8-deleting.spec.ts#L8) |
| TC-US8-03 | US-8 | Block suspended publication | [e2e/us8-deleting.spec.ts:12](../../e2e/us8-deleting.spec.ts#L12) |
| TC-US8-04 | US-8 | List suspended users | [e2e/us8-deleting.spec.ts:22](../../e2e/us8-deleting.spec.ts#L22) |
| TC-US8-05 | US-8 | Show suspended account fields | [e2e/us8-deleting.spec.ts:27](../../e2e/us8-deleting.spec.ts#L27) |
| TC-US8-06 | US-8 | Review violation history | [e2e/us8-deleting.spec.ts:32](../../e2e/us8-deleting.spec.ts#L32) |
| TC-US8-07 | US-8 | Confirm permanent deletion | [e2e/us8-deleting.spec.ts:41](../../e2e/us8-deleting.spec.ts#L41) |
| TC-US8-08 | US-8 | Cancel permanent deletion | [e2e/us8-deleting.spec.ts:47](../../e2e/us8-deleting.spec.ts#L47) |
| TC-US8-09 | US-8 | Permanently remove account | [e2e/us8-deleting.spec.ts:52](../../e2e/us8-deleting.spec.ts#L52) |
| TC-US8-10 | US-8 | Apply documented user deletion rules | [e2e/us8-deleting.spec.ts:57](../../e2e/us8-deleting.spec.ts#L57) |
| TC-US8-11 | US-8 | Confirm success to administrator | [e2e/us8-deleting.spec.ts:66](../../e2e/us8-deleting.spec.ts#L66) |
| TC-US8-12 | US-8 | Prevent use of deleted account | [e2e/us8-deleting.spec.ts:71](../../e2e/us8-deleting.spec.ts#L71) |
| TC-US8-13 | US-8 | Refuse deletion of active account | [e2e/us8-deleting.spec.ts:84](../../e2e/us8-deleting.spec.ts#L84) |
| TC-US8-14 | US-8 | Refuse another user deleting account | [e2e/us8-deleting.spec.ts:90](../../e2e/us8-deleting.spec.ts#L90) |
| TC-US8-15 | US-8 | Handle nonexistent account | [e2e/us8-deleting.spec.ts:96](../../e2e/us8-deleting.spec.ts#L96) |
| TC-US8-16 | US-8 | Retain account on related-data failure | [e2e/us8-deleting.spec.ts:106](../../e2e/us8-deleting.spec.ts#L106) |
| E2E-01 | US-5, US-6 | Report and remove asset | [e2e/moderation-workflows.spec.ts:3](../../e2e/moderation-workflows.spec.ts#L3) |
| E2E-02 | US-5, US-7 | Report and reject | [e2e/moderation-workflows.spec.ts:20](../../e2e/moderation-workflows.spec.ts#L20) |
| E2E-03 | US-5, US-6, US-8 | Repeated violations, suspension and account deletion | [e2e/moderation-workflows.spec.ts:34](../../e2e/moderation-workflows.spec.ts#L34) |

## Detailed test cases

Execution results, actual observations and evidence for the same IDs are maintained in [the execution report](acceptance-test-report-us5-us8.md).

### TC-US5-01 — Register an asset report

- Related User Story: US-5.
- Preconditions: Active owner has a published asset; a different user is signed in.
- Test steps: Open asset; click Report this asset; choose Spam; Continue; Send report.
- Expected result: 201; report references the correct asset, owner and author; owner violations stay zero; asset stays available.

### TC-US5-02 — Verify permitted reasons

- Related User Story: US-5.
- Preconditions: Active reporter views a published asset.
- Test steps: Open Report; inspect reason radio group; submit each of the five reason values on separate assets.
- Expected result: Exactly five choices; inappropriateContent, copyright, spam, brokenFile and other each persist.

### TC-US5-03 — Verify initial report status and date

- Related User Story: US-5.
- Preconditions: Active reporter and published asset.
- Test steps: Read database clock; submit report in UI; read persisted report and database clock again.
- Expected result: Status open; createdAt matches persisted UTC creation time between the database-clock bounds.

### TC-US5-04 — Verify success notification

- Related User Story: US-5.
- Preconditions: Active reporter and published asset.
- Test steps: Submit the report using the browser.
- Expected result: User sees Thanks, your report was sent.

### TC-US5-05 — Verify administrator visibility

- Related User Story: US-5.
- Preconditions: A report has been submitted in the browser.
- Test steps: Sign in as admin; open Reports; query open reports for the asset owner.
- Expected result: Correct report appears in the UI and API open list.

### TC-US5-06 — Prevent duplicate open reports

- Related User Story: US-5.
- Preconditions: One open report by this author on this asset exists.
- Test steps: Send two concurrent duplicate API requests; reload asset and repeat report submission in UI; inspect rows.
- Expected result: Both API requests return 409; UI explains existing report; exactly one report row remains; violations unchanged.

### TC-US5-07 — Refuse guest reporting

- Related User Story: US-5.
- Preconditions: Published asset; fresh browser without cookies.
- Test steps: Click Report; send direct guest report POST; inspect rows.
- Expected result: UI redirects to login; API returns 401; no report is saved.

### TC-US5-08 — Reject missing and invalid reasons

- Related User Story: US-5.
- Preconditions: Signed-in reporter and published asset.
- Test steps: Open Report without selecting reason; send absent, empty, null, unknown and array reason payloads.
- Expected result: Continue is disabled; all invalid POSTs return 400; no report row is created.

### TC-US5-09 — Cancel without saving

- Related User Story: US-5.
- Preconditions: Signed-in reporter and published asset.
- Test steps: Open Report; select reason; Cancel; reload asset; inspect reports and owner.
- Expected result: Dialog closes; reporting stays available; no report exists; violations remain zero.

### TC-US6-01 — Filter open reports

- Related User Story: US-6.
- Preconditions: One open report and another rejected report exist.
- Test steps: Open admin Reports with default filter.
- Expected result: Open filter is selected; open report visible; rejected report excluded.

### TC-US6-02 — Display report facts

- Related User Story: US-6.
- Preconditions: An open report exists.
- Test steps: Open report detail; inspect asset, owner, author, reason and date; compare API fields.
- Expected result: UI facts are populated and API facts match the original report.

### TC-US6-03 — Accept through the browser

- Related User Story: US-6.
- Preconditions: Admin and an open report.
- Test steps: Open Reports; follow report link; Accept report; confirm.
- Expected result: UI shows acceptance; accept action disappears; persisted status resolved.

### TC-US6-04 — Persist resolved decision

- Related User Story: US-6.
- Preconditions: Admin and an open report.
- Test steps: Record current time; accept through UI; inspect report row.
- Expected result: Status resolved; decidedBy is admin; decidedAt falls within action time bounds.

### TC-US6-05 — Audit report acceptance

- Related User Story: US-6.
- Preconditions: Admin and an open report.
- Test steps: Accept in UI; inspect community audit row and aggregated audit API.
- Expected result: Exactly one reportResolved entry identifies admin, report, object type, service and current date.

### TC-US6-06 — Attribute a single owner violation

- Related User Story: US-6.
- Preconditions: Different owner and report author, both initially at zero.
- Test steps: Accept in UI; read both accounts and persisted violation row.
- Expected result: Owner becomes one; reporter remains zero; violation row connects report ID to owner ID.

### TC-US6-07 — Preserve asset and owner after acceptance

- Related User Story: US-6.
- Preconditions: An open report and active owner.
- Test steps: Accept; reload owner; open asset as reporter; download file.
- Expected result: Owner remains ACTIVE with one violation; asset page and download remain available.

### TC-US6-08 — Suspend on the fifth acceptance

- Related User Story: US-6.
- Preconditions: Four genuine reports have been accepted against separate assets.
- Test steps: Verify ACTIVE at four; create fifth report; accept via UI; read owner, author and sessions.
- Expected result: Owner SUSPENDED with five; author unchanged; owner refresh sessions revoked.

### TC-US6-09 — Do not count resolved report twice

- Related User Story: US-6.
- Preconditions: Report has already been accepted.
- Test steps: Snapshot report; send another accept POST; inspect report, owner and audit.
- Expected result: 409; report unchanged; exactly one violation and one audit decision.

### TC-US6-10 — Enforce admin-only acceptance

- Related User Story: US-6.
- Preconditions: Ordinary reporter and an open report.
- Test steps: Navigate to admin detail as user; send direct accept POST.
- Expected result: No accept control; 403; report stays open; no violation.

### TC-US6-11 — Delete asset as a separate admin action

- Related User Story: US-6.
- Preconditions: Report is accepted and asset still exists.
- Test steps: Confirm asset still available; use Delete asset and its confirmation; inspect audit and history.
- Expected result: Asset deletion is separate; assetDeleted audit entry exists; resolved report remains.

### TC-US6-12 — Apply asset deletion rules

- Related User Story: US-6.
- Preconditions: Accepted report; asset file/preview; review; foreign collection link; rejected and open reports.
- Test steps: Capture storage keys; delete asset via UI; inspect APIs, catalog/community rows and S3 objects.
- Expected result: Asset/files/preview/reviews/links/open/rejected reports removed; collection and resolved history survive; assetId becomes null.

### TC-US6-13 — Remove public access after deletion

- Related User Story: US-6.
- Preconditions: Accepted report and its existing asset.
- Test steps: Delete via UI; open catalogue and deleted detail; query name search and download.
- Expected result: Asset absent from catalogue/search; detail shows Asset not found; download 404.

### TC-US6-14 — Preserve asset when related deletion fails (supplemental)

- Related User Story: US-6.
- Preconditions: Accepted report, review and asset files; latest BM US-3 A4 applies to admin asset deletion.
- Test steps: Install targeted review DELETE trigger raising an exception; delete asset via UI; inspect response, asset row, related data and objects; remove trigger in finally.
- Expected result: Error shown; no success; asset and files remain available because related data deletion failed.

### TC-US7-01 — Open report for denial

- Related User Story: US-7.
- Preconditions: Admin and an open report.
- Test steps: Open Reports and follow the asset report link.
- Expected result: Deny action visible; persisted status still open.

### TC-US7-02 — Deny through the browser

- Related User Story: US-7.
- Preconditions: Admin and an open report.
- Test steps: Click Deny report and confirm.
- Expected result: Rejection confirmation; persisted report rejected.

### TC-US7-03 — Persist rejected decision

- Related User Story: US-7.
- Preconditions: Admin and an open report.
- Test steps: Record action time; deny via UI; inspect report row.
- Expected result: Status rejected; correct admin and decision date.

### TC-US7-04 — Audit rejection

- Related User Story: US-7.
- Preconditions: Admin and an open report.
- Test steps: Deny via UI; inspect audit table and aggregated audit API.
- Expected result: Exactly one reportRejected decision with the correct actor and report.

### TC-US7-05 — Move report between filters

- Related User Story: US-7.
- Preconditions: Admin and an open report.
- Test steps: Deny via UI; inspect default open list; choose Rejected filter.
- Expected result: Absent from open list and present under rejected with correct report link.

### TC-US7-06 — Keep the rejected asset public

- Related User Story: US-7.
- Preconditions: Admin and an open report.
- Test steps: Deny; view detail as guest; query catalogue and download.
- Expected result: Asset detail, catalogue entry and download remain accessible.

### TC-US7-07 — Preserve owner account

- Related User Story: US-7.
- Preconditions: Owner account snapshot before denial.
- Test steps: Deny report via UI; read owner again.
- Expected result: All returned account fields match the snapshot.

### TC-US7-08 — Do not add violations on denial

- Related User Story: US-7.
- Preconditions: Owner and reporter initially have zero violations.
- Test steps: Deny; inspect both counters, violation rows and reportResolved audit rows.
- Expected result: Both counters zero; no violation or acceptance audit entry.

### TC-US7-09 — Prevent reopening and accepting rejected report

- Related User Story: US-7.
- Preconditions: Report already rejected.
- Test steps: Send accept and deny POSTs; unsupported PATCH to open; inspect UI controls and persisted snapshot.
- Expected result: 409 for closed decisions; PATCH 404; no decision/reopen controls; report and count unchanged.

### TC-US7-10 — Enforce admin-only rejection

- Related User Story: US-7.
- Preconditions: Ordinary user and an open report.
- Test steps: Visit admin detail as user; send direct deny POST.
- Expected result: No deny control; API 403; report remains open; owner violations zero.

### TC-US8-01 — Remain active at four violations

- Related User Story: US-8.
- Preconditions: Active owner and reporter.
- Test steps: Publish four assets; report each; admin accepts each; inspect counter after every decision.
- Expected result: Counter progresses 1–4; owner stays ACTIVE with suspendedAt null.

### TC-US8-02 — Suspend at five violations

- Related User Story: US-8.
- Preconditions: Active owner and reporter.
- Test steps: Publish/report/accept five assets; inspect each transition.
- Expected result: Counter progresses exactly; fifth acceptance changes status to SUSPENDED with suspendedAt populated.

### TC-US8-03 — Block suspended publication

- Related User Story: US-8.
- Preconditions: Five genuine accepted reports; owner browser retains its pre-suspension cookie.
- Test steps: Send multipart asset POST; open New asset; inspect publish control and owner asset rows.
- Expected result: API 403; suspension message; Publish disabled; no new asset row.

### TC-US8-04 — List suspended users

- Related User Story: US-8.
- Preconditions: Owner suspended through five accepted reports.
- Test steps: Open admin Suspended users.
- Expected result: Suspended users heading and owner link visible.

### TC-US8-05 — Show suspended account fields

- Related User Story: US-8.
- Preconditions: Owner suspended through five accepted reports.
- Test steps: Open suspended list; inspect owner row.
- Expected result: Cells show username, suspended and 5.

### TC-US8-06 — Review violation history

- Related User Story: US-8.
- Preconditions: Five resolved reports and their assets belong to owner.
- Test steps: Open suspended list; click owner profile; inspect history table; query owner-filtered resolved reports.
- Expected result: Profile correct; five history rows show all assets; API returns the same five report IDs.

### TC-US8-07 — Confirm permanent deletion

- Related User Story: US-8.
- Preconditions: Suspended owner.
- Test steps: Open profile; click Delete account without confirming.
- Expected result: Delete this account? alert dialog warns about permanence; account remains suspended.

### TC-US8-08 — Cancel permanent deletion

- Related User Story: US-8.
- Preconditions: Suspended owner account snapshot.
- Test steps: Open deletion dialog; Cancel; read account and deletion audit.
- Expected result: Dialog closes; snapshot unchanged; no userDeleted audit row.

### TC-US8-09 — Permanently remove account

- Related User Story: US-8.
- Preconditions: Suspended owner.
- Test steps: Confirm deletion in browser; inspect identity account/sessions/violations and missing profile.
- Expected result: Account permanently absent; session/violation rows gone; userDeleted audit exists; profile reports not found.

### TC-US8-10 — Apply documented user deletion rules

- Related User Story: US-8.
- Preconditions: Owner review/collection and open/rejected/resolved reports on a foreign asset; five owned assets and five resolved reports; related review/foreign collection/open/rejected reports.
- Test steps: Capture all owner object keys; delete through UI; inspect all three databases, public APIs and S3 objects.
- Expected result: Owned assets/files and user-owned reviews/collections/open reports removed; owner sessions/violations removed; decided authored reports, resolved owner history, foreign asset and foreign collection survive.

### TC-US8-11 — Confirm success to administrator

- Related User Story: US-8.
- Preconditions: Suspended owner.
- Test steps: Confirm browser deletion; inspect notice and stored absence.
- Expected result: Administrator sees username was deleted; actual account deletion and audit verified.

### TC-US8-12 — Prevent use of deleted account

- Related User Story: US-8.
- Preconditions: Suspended owner is deleted.
- Test steps: Inspect suspended and active lists; read account; attempt API login and fresh browser login.
- Expected result: Account absent from lists; account GET 404; API and UI login 401; login error visible.

### TC-US8-13 — Refuse deletion of active account

- Related User Story: US-8.
- Preconditions: Four genuine accepted reports; owner still ACTIVE.
- Test steps: Open admin profile; send direct DELETE; compare account.
- Expected result: Delete account action unavailable; API 409; account unchanged.

### TC-US8-14 — Refuse another user deleting account

- Related User Story: US-8.
- Preconditions: Suspended owner; ordinary reporter signed in.
- Test steps: Visit admin user profile as reporter; direct DELETE.
- Expected result: No delete action; API 403; suspended account unchanged.

### TC-US8-15 — Handle nonexistent account

- Related User Story: US-8.
- Preconditions: Admin; random UUID and a genuinely deleted suspended account.
- Test steps: DELETE unknown UUID; delete suspended fixture; repeat DELETE; open unknown profile.
- Expected result: 404 with clear error; deletion audit not duplicated; UI Account not found.

### TC-US8-16 — Retain account on related-data failure

- Related User Story: US-8.
- Preconditions: User-owned review on foreign asset; five genuine accepted reports; suspended owner.
- Test steps: Install targeted PostgreSQL review DELETE trigger; confirm account deletion in UI; inspect error, account, assets and audit; remove trigger in finally; retry deletion.
- Expected result: 502/503; visible error and no success; account unchanged/SUSPENDED; related transaction rolled back; assets retained; no userDeleted; normal retry succeeds.

### E2E-01 — Report and remove asset

- Related User Story: US-5, US-6.
- Preconditions: Active owner, different reporter and admin with real browser sessions.
- Test steps: Owner publishes via UI; reporter submits via UI; admin opens/accepts via UI; verify owner counter and continued public access; seed related test content through API; admin separately deletes via UI; verify all deletion rules and audit history.
- Expected result: One owner violation, no reporter violation; deletion happens only after separate action; objects and related data removed; resolved report and audit retained.

### E2E-02 — Report and reject

- Related User Story: US-5, US-7.
- Preconditions: Active owner, reporter and admin with real browser sessions.
- Test steps: Owner publishes via UI; reporter submits via UI; admin opens/denies via UI; inspect rejected filter, persisted status, owner, catalogue and download.
- Expected result: Rejected report and audit; owner account/count unchanged; asset stays public.

### E2E-03 — Repeated violations, suspension and account deletion

- Related User Story: US-5, US-6, US-8.
- Preconditions: Active owner and reporter; admin; unrelated user/content controls.
- Test steps: Owner publishes five assets via UI; reporter reports each via UI; admin opens/accepts each via UI; verify each counter and 4/5 boundary; verify publication refusal; open suspended list/profile and five-entry history; cancel deletion; verify suspension; confirm deletion; inspect content, sessions, objects and retained moderation history.
- Expected result: Exact counter 1–5 on owner; suspension only at five; publication 403; cancellation preserves account; final deletion follows documented rules; five resolved reports and audits survive.
