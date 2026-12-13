# Sprint 1–2 regression report

## Git and assessment

- Branch: `test/sprint-1-2-regression`; base branch: `main` / `origin/main`.
- Base commit: `840ee679efb30364e3c7c2de1a3185e4c42b5674`. Local main matched origin/main; no old local commits were carried into this branch.
- Original regression commit: `6ecfbe6`; the follow-up fixes remain on the same branch and were explicitly authorized by the user after CI reproduced both failures.
- **Follow-up local validation passes:** both observed defects are fixed, the 32 PostgreSQL regressions pass, and the complete backend suite has no unexpected failures. No dependencies, migrations, CI configuration or unrelated behavior were changed.
- The user supplied the before-fix GitHub Actions failure log. No remote CI run of the fixes has been verified; the local CI-equivalent catalog command passes.

## Evidence and scope

The supplied task requirements, README, `docs/asset-preview/spec.md`, schemas, migrations, production code and existing tests were reviewed. Neither PBS_Tym1_S3_W1.xlsx nor the complete updated Business Model was present in the repository. Their full contents were requested but were not available during this run. Full-source reconciliation is therefore BLOCKED; references to their requirements below refer to the excerpts supplied in the task, not independently inspected pages.

The repository has identity, catalog, community and mailer workspaces, with React/Vite frontend code. Existing tests use Vitest, Node's test runner, native fetch, RSA/JWT helpers and in-memory infrastructure doubles. No frontend or browser/E2E test runner or coverage tooling is configured. No invented coverage percentage is reported.

Relevant history includes suspension enforcement for reviews (`30c1cca`, `49490db`), cascade deletion (`acd255b`), user deletion (`9d5ee59`), moderation (`7733aa5`, `4673dbb`), report-name fixes (`c759f86`), mailer integration (`d577aae`) and owner decision notification (`b25d138`). Existing `US10_TEST_REPORT.md` and the README document DEF-US10-01. The README's claim that reviews also lack a status check is stale: the current controller checks it and existing US-4 tests pass.

### New integration coverage

Created files:

- `services/catalog/test/sprint-1-2-regression.spec.ts`: 32 PostgreSQL-backed cases, automatically included by the catalog workspace's existing Vitest command.
- `services/catalog/test/helpers/regression-data.ts`: isolated schemas, committed migrations, complete SQL snapshots, controlled database errors and the S3 boundary double.
- `docs/testing/sprint-1-2-regression-report.md`: coverage matrix, execution evidence, defects, setup and limitations.

The original regression task reused all 217 baseline cases. The follow-up strengthens asset cleanup/audit rollback assertions and adds three identity cases for insufficient (zero/four) and above-threshold (six) violations. Existing five-violation success cases remain in use. The identity Prisma double now supports the actual numeric `gte` filter.

Three real Express applications communicate over loopback HTTP. Actual registration, Argon2 hashing, login, JWT verification, role/ownership checks, multipart parsing, controllers, models, transactions and database cascades execute. Only external S3 and environment/client wiring are replaced. SQL snapshots use a separate pg connection pool, so assertions verify committed database state rather than a Prisma in-memory double. The three service databases are represented by three isolated random schemas in one disposable PostgreSQL instance; production services never make cross-database queries.

A small call-through observer awaits the real download-counter write after response streaming. It changes no business behavior and avoids sleeps or response-finish races. SQL triggers deterministically fail specific audit/collection writes and are removed in finally blocks. Database fixtures and object data are cleared per test; clients, servers and schemas are removed during teardown.

Notifications are explicitly disabled by empty test mailer settings. Existing notification suites use their own fake transports. **No real e-mails were sent.** No production database, application .env, AWS/SMTP credentials or paid service was accessed.

## Coverage matrix

Paths in this matrix are relative to `services/`. `R` means `catalog/test/sprint-1-2-regression.spec.ts`; its quoted test-name prefix identifies the executable case. PASS applies to the named executed assertions, not every possible subscenario in that area. FAIL denotes an observed assertion failure. BLOCKED denotes unavailable evidence or an unresolved acceptance rule; NOT COVERED denotes no reliable automated test. No available configured test suite was left NOT RUN.

| Sprint | User Story / Functionality | Scenario ID | Scenario description | Existing or newly added test | Test file and test name | Execution status | Notes or related defect |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Authentication/roles | REG-S1-01 | Registration, duplicates/invalid data, password hashing, login, logout/refresh revocation, protected operations | Existing + new | `identity/test/http.spec.ts` TC-01–10; `role-middleware.spec.ts`; R `REG-S1-01: registration hashes passwords...` and three invalid-registration variants | PASS | Real SQL complements existing JWT tampering/role tests. Logout does not immediately revoke a copied access JWT; refresh is revoked per actual contract |
| 1 | Publishing | REG-S1-02 | File/preview/tags/owner saved; catalogue/My assets; validation and cleanup | Existing + new | `catalog/test/asset-preview.spec.ts`; `am-alignment.spec.ts`; R `REG-INT-01...`, nine `publishing with...` variants, `a genuinely suspended owner...` | PASS | Missing name/type/file/preview, invalid file/preview, oversize file/preview and unknown tag leave SQL/object snapshot unchanged; a valid 1-pixel PNG is used |
| 1 | Tags | REG-S1-03 | Normalize, create, associate, avoid case duplicates | Existing + new | `catalog/test/tag-create.spec.ts`; `tags.test.ts`; R `REG-INT-01...` | PASS | SQL uniqueness and real asset-tag records checked; shared tags preserved during deletion |
| 1 | Editing | REG-S1-04 | Owner metadata/tags/preview edits, immutable IDs/file/owner, audit, non-owner rejection | Existing + new | `catalog/test/us-2-permissions.spec.ts`; `am-alignment.spec.ts`; R `REG-INT-01...`, `REG-INT-02...`, `REG-S1-04/05...` | PASS | Reviews, rating and download count remain intact; preview object replaced |
| 1 | Asset deletion | REG-S1-05 | Successful deletion, catalogue/My assets removal, files, related rows and retained history | Existing + new | R `REG-INT-01...`, `REG-INT-03...`; existing US-8 content tests | PASS | Resolved reports retained with null assetId; collections, unrelated content and shared tags retained; repeat deletion 404 |
| 1 | Asset deletion alternatives | REG-S1-05 | Audit failure rollback; storage failure logs but deletion succeeds | New | R three `REG-INT-05: failure to write...` variants; `REG-S1-05: a storage deletion error...` | PASS | Actual rollback; uploaded files cleaned after failed creation; permitted leftover storage object explicitly verified on storage failure |
| 1 | Asset deletion failure integrity | REG-S1-05 | No orphaned references after related cleanup fails | New | R `REG-S1-05/INT-06: failed community cleanup must not leave reviews or collection links pointing to a missing asset` | PASS | DEF-REG-01 fixed: 502 retains the complete SQL/object snapshot; retry deletes the asset and dependents |
| 1 | Download/search | REG-S1-06 | Guest/registered bytes and +1 counter, missing assets and storage errors, name search and AND tags | Existing + new | `catalog/test/us-9-download.spec.ts` TC-01–07; R `REG-INT-02...`, two `REG-S1-06: ... never increments...` variants, `REG-S1-06/07...` | PASS | Search includes case insensitivity and literal `%`; failed object-open requests leave count unchanged |
| 1 | Catalogue/detail | REG-S1-07 | Guests/accounts, DTO, names, preview, type, rating, count, paging, empty/deleted results | Existing + new | `identity/test/http.spec.ts` TC-08; R `REG-INT-01...`, `REG-S1-06/07...`, `REG-INT-02...` | PASS | SQL-backed API behaviour; browser rendering not asserted |
| 2 | Reviews | REG-S2-01 | Valid author/date/rating, exact average, existing rows, owner/duplicate/invalid/suspended refusal | Existing + new | `community/test/us-4-review-validation.spec.ts` TC-US4-01–09; R `REG-INT-02...` | PASS | Ratings 3, 5, 5 give 4.3; real SQL review rows preserved during edit. Targeted S3 suspension coverage reused |
| 2 | Reporting | REG-S2-02 | Author/asset/reason/date/open status, admin list, duplicate prevention, no implicit account deletion/suspension | Existing + new | `community/test/us-5-duplicate-report.spec.ts` TC-01–12; R `REG-INT-04/05...` | PASS | No implicit suspension before decision; real SQL report/account state checked |
| 2 | Accept report | REG-S2-03 | Resolve once, fifth violation suspends, no implicit asset/user deletion, audit | Existing + new | `community/test/us-6-report-accept.spec.ts` TC-US6-01–10; R `REG-INT-04/05...` | PASS | Real identity calls, five violation rows, session revocation and repeat acceptance 409; explicit later deletion covered separately |
| 2 | Reject report | REG-S2-04 | Rejected status/filter/get/audit, unchanged owner at four and asset | New + existing supporting tests | R `REG-INT-04/05...`; `community/test/report-emails.spec.ts`; `report-names.spec.ts` | PASS | Rejection no longer open and retrievable as rejected; no deletion/suspension. Notification contracts separately reused with fakes |
| 2 | User deletion | REG-S2-05 | Eligible suspended account removal, history/list, SQL cascades, unrelated content, admin protection and unauthorized refusal | Existing + new | `identity/test/us-8-user-delete.spec.ts` TC-US8-01–12; R `REG-S2-05/INT-06...`, two `a suspended administrator...` variants | PASS | Sessions/violations cascade; decided reports/audit retained; other collections/links/shared tags retained; subsequent account get/me/login rejected |
| 2 | User deletion failure | REG-S2-05 | Community failure preserves the account and all affected SQL state | Existing + new | R `REG-S2-05: community transaction failure preserves the suspended account and every dependent row` | PASS | Error injected after authored-review deletion, proving actual rollback |
| 2 | User deletion eligibility | REG-S2-05 | Reject suspended account below five confirmed violations | New | R `REG-S2-05: a suspended account with only four confirmed violations is ineligible for permanent deletion` | PASS | DEF-REG-02 fixed: 409 before cleanup; account/content snapshot unchanged |
| 2 | Collections | REG-S2-06 | Required/optional fields, limits, owner, initially empty, My collections/private access, invalid requests | Existing + new | `community/test/us-10-collection-visibility.spec.ts` TC-US10-01–12/14; R collection setup and deletion interaction | PASS | Only unambiguous active-user behaviour contributes to acceptance verdict |
| 2 | Suspended collection policy | REG-S2-06 | Reconcile Business Model prohibition with PBS permission | Existing expected-failure test; no new policy assertion | `community/test/us-10-collection-visibility.spec.ts` TC-US10-13 (`it.fails`) | BLOCKED | CONFLICT-01; existing expected failure executed unchanged, but no contradictory new acceptance rule was selected |
| 2 | Add to collection | REG-S2-07 | Correct links/content, duplicates, privacy, invalid refs and unrelated content | Existing + new | `community/test/us-11-collection-add-asset.spec.ts` TC-US11-01–09; R `REG-INT-03...`, `REG-S2-05/INT-06...` | PASS | SQL link contents/preservation checked. US-11.1 removal not added to scope |
| Cross | Asset lifecycle | REG-INT-01 | Real registration/authentication, publish/list/edit/delete | New | R `REG-INT-01: authenticated asset lifecycle...` | PASS | File/preview bytes at storage boundary and SQL/audit identifiers |
| Cross | Reviews/download/edit | REG-INT-02 | Preserve review rows, exact rating and count across edit | New | R `REG-INT-02: reviews and guest/registered downloads...` | PASS | Download count 0→1→2; reviews 3/5/5 remain; preview replacement works |
| Cross | Asset deletion/collections | REG-INT-03 | Dependent rows and links removed; retained reports/collections/tags | New | R `REG-INT-03: deleting an asset removes dependents...` | PASS | Different collection owners, shared tags and unrelated asset/review preserved |
| Cross | Moderation/suspension | REG-INT-04 | Reject at four, accept to five, no implicit deletion | New | R `REG-INT-04/05: rejection at four violations...` | PASS | Unauthorized decision 403 leaves full SQL snapshot unchanged |
| Cross | Audit consistency | REG-INT-05 | Correct actor/action/target; rollback and retained history | Existing + new | R lifecycle/audit-trigger/moderation/user-deletion cases; `identity/test/audit-log-read.spec.ts`; `community/test/audit-log-list.spec.ts` | PASS | Creation/edit/deletion/acceptance/rejection/user deletion checked |
| Cross | Database integration | REG-INT-06 | Clean migrations, committed persistent state, relationship consistency | New + CI checks | R and `catalog/test/helpers/regression-data.ts`; Prisma commands below | PASS | Normal paths and cleanup-failure referential integrity pass after DEF-REG-01 fix |
| Sources | Complete requirements traceability | SOURCE-01 | Independently inspect PBS and full Business Model | Unavailable | Named files absent from repository | BLOCKED | Supplied task excerpts used; no unsupported page/worksheet claims |
| UI | Browser acceptance | UI-01 | Navigation, catalogue/detail rendering and cancellation of asset/user deletion | None | No frontend/E2E suite configured | NOT COVERED | Frontend lint/build are successful static/build checks, not browser tests |
| Cross | Additional failure/recovery cases | GAP-01 | Mid-stream download interruption and cross-service reconciliation/retry after every possible partial failure | None beyond listed existing/new cases | No additional reliable coverage added | NOT COVERED | Object-open failures and selected transaction errors covered; universal fault tolerance not claimed |
| External | Live providers | GAP-02 | Real S3 durability/permissions and SMTP delivery | Mocked at boundary | Existing and new provider doubles | NOT COVERED | Deliberately no live credentials or real e-mails |

## Execution results

Environment: Node 24.15.0, npm 11.12.1, disposable PostgreSQL 17. Baseline ran before test-file edits. Baseline found 217 executable/declared cases across 19 Vitest files and one Node test file; the final suite adds one Vitest file and 32 cases.

| Suite | Phase | Total cases | Passed | Failed | Skipped | Existing expected failure |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Backend workspaces | Baseline | 217 | 214 | 0 | 2 | 1 |
| New PostgreSQL suite | Before fixes | 32 | 30 | 2 | 0 | 0 |
| Backend workspaces | Before fixes | 249 | 244 | 2 | 2 | 1 |
| New PostgreSQL suite | After fixes | 32 | 32 | 0 | 0 | 0 |
| Backend workspaces | After fixes | 252 | 249 | 0 | 2 | 1 |
| Frontend tests | Both | — | — | — | — | — |
| Browser/E2E tests | Both | — | — | — | — | — |

Frontend and E2E test suites are not configured, rather than passing empty suites. Two requirement-level validations are BLOCKED outside executable-test totals (SOURCE-01 and CONFLICT-01); there are no remaining environment-blocked backend executions.

After-fix per-workspace totals: identity 80 pass/2 existing skips; catalog 73 Vitest passes plus 7 Node passes; community 79 passes/1 existing expected failure; mailer 10 passes. Vitest classifies an expected failure as a successful test in JSON; it is separated above to avoid disguising the legacy issue. Existing passing tests continue to pass.

Before fixes, normal, shuffled (seed 12), individual-case and CI-environment runs reproduced 30 passes/two failures. All 32 cases also ran independently after a clean npm ci. No order-dependent or flaky result was observed. The new cases are not marked it.fails, and assertions are not weakened. Soft assertions collected the original failures without weakening the requirements. After fixes, the focused run passed 48/48 (32 PostgreSQL and 16 identity cases); the full workspace run and a repeated catalog run using CI database discovery also passed.

### CI-equivalent validation

- Clean lockfile install and generation of all Prisma clients: PASS.
- Full backend workspace tests after fixes: PASS, with two existing skips and one existing expected failure. The original run failed only for DEF-REG-01/02.
- All backend production typechecks and builds: PASS. Identity/community/mailer test typechecks run in their existing test scripts; catalog test typecheck was run explicitly: PASS.
- Frontend lint (`--deny-warnings`) and TypeScript/Vite build: PASS at baseline and final. Existing large-chunk advisory remains.
- Prisma validate, migrate deploy to empty databases and schema/migration comparison: PASS for identity, catalog, community and mailer; no schema differences.
- Identity/catalog/community/frontend Docker image builds matching this repository's CI jobs: PASS locally; no push or deployment. There is no mailer image job in this CI workflow.
- Diff/whitespace checks: PASS. No separate formatter/backend linter is configured in CI.
- The user-supplied remote catalog CI log confirmed both original failures. The same catalog command now passes locally in CI mode; no remote CI result for the fixes is claimed.
- Backend typechecks/builds, catalog test typecheck, frontend lint and frontend build were rerun successfully after the fixes. Migration/install/Docker results above are from the original regression run; these checks were not repeated because schemas, dependencies and container configuration did not change.

## Defects and requirement conflicts

### DEF-REG-01 — US-3: failed cross-service cleanup leaves orphaned review and collection references

Severity: High (data integrity). Test: `REG-S1-05/INT-06: failed community cleanup must not leave reviews or collection links pointing to a missing asset` in R.

Preconditions: an authenticated owner, published asset, existing review and collection link. Reproduction: install a test-only BEFORE DELETE trigger on community.collection_asset that raises an error, then DELETE the asset as its owner. This models a community database failure after earlier cleanup statements have run. The trigger is always removed afterward.

Expected: failure is reported and dependent references do not point to a missing asset, whether achieved by retaining the asset, completing cleanup or another approved recovery mechanism. The test deliberately does not prescribe a distributed-transaction design.

Before fix: HTTP 502 (`Deleting the reviews, collection items and reports of the asset failed`); catalog deletion and file removal have already completed; the community transaction rolls back, retaining one review and one collection link whose asset no longer exists. Both integrity assertions fail. A repeated public asset DELETE would find no asset; recovery semantics need definition/implementation.

Original source: `services/catalog/src/controllers/asset.controller.ts`, `remove`, committed AssetModel.remove before calling community and removed files even on failure.

Resolution: `services/catalog/src/models/asset.model.ts`, `remove`, now awaits the supplied community cleanup callback inside the catalog transaction, after authorization and the audit write. A returned cleanup error rolls back catalog changes, and the controller never starts file deletion. Tests verify a complete unchanged SQL/storage snapshot, successful retry, and preservation of existing community content when the audit write fails.

Limitation: this is not a distributed transaction. An ambiguous HTTP timeout after a successful community commit or a catalog commit failure after successful cleanup can still require recovery. Those broader failure semantics were not introduced or claimed by this fix.

### DEF-REG-02 — US-8: suspended account below the five-violation prerequisite is deleted

Severity: High (irreversible account/content removal outside the supplied eligibility rule). Test: `REG-S2-05: a suspended account with only four confirmed violations is ineligible for permanent deletion` in R.

Preconditions: registered USER with four genuine violation rows and content; fixture marks it SUSPENDED to isolate the violation-count precondition, representing an inconsistent/legacy/manual-suspension state. Reproduction: DELETE `/api/users/:id` with the authenticated admin cookie.

Expected: rejection with unchanged account/content. HTTP 409 is inferred from the existing precondition-error convention; no dedicated insufficient-violations response is documented.

Before fix: HTTP 204; account, sessions, violation rows, asset, links and stored objects were removed, and userDeleted was recorded. Snapshot preservation fails as well as the response assertion.

Original source: `services/identity/src/controllers/user.controller.ts`, `remove`, validated role and suspension only; `services/identity/src/models/user.model.ts`, `delete`, repeated only id/role/status conditions.

Resolution: the controller now rejects counts below MAX_CONFIRMED_VIOLATIONS before content cleanup, using the existing HTTP 409 precondition convention. The transactional delete query independently requires `confirmedViolations >= 5`, alongside USER and SUSPENDED. PostgreSQL verifies HTTP 409 and unchanged persistent state for four violations. Identity tests cover zero/four violations through both the endpoint and model, and successful deletion above the threshold; existing cases cover exactly five. Concurrent changes during cross-service user cleanup remain outside the scope of this threshold fix.

### CONFLICT-01 — suspended users and collections

The supplied Business Model excerpt (pages 34–35) prohibits suspended collection creation, while the supplied PBS task allows suspended users to create collections and add/remove assets. README labels current behaviour DEF-US10-01, and TC-US10-13 is an existing expected failure asserting prohibition. Production CollectionController.create has no current-status lookup. Those facts were documented, not silently used to choose between conflicting acceptance rules.

The legacy expected-failure test remains untouched. New regression checks use active collection owners and test only unambiguous creation, privacy, ownership, linking and deletion integrity. Product/specification reconciliation is required before deciding suspended collection acceptance; no contradictory new assertions were introduced.

## Configuration and repeatability

New tests need PostgreSQL, but no production credentials. Locally, explicitly set SPRINT12_TEST_DATABASE_URL to a loopback database named regression_test*. In CI, CI=true automatically uses the existing local DATABASE_URL; database name ci is allowed. Other hosts/names and URL parameters are refused. Application .env files are never used by the new suite.

The existing catalog workspace command discovers the new .spec.ts without package or CI changes. CI's npm ci generates all clients, and its PostgreSQL role has the required schema/table/function privileges. Local runs without explicit test DB configuration skip the new database suite, leaving existing tests available; the final recorded results above are from fully enabled runs, not that skipped mode. CI automatically enables the suite, so local absence of a DB must not be used to claim this branch is green.

Schemas are generated anew, migrations and fixtures are automatic, and teardown removes only this run's schemas. No manually seeded account or external service is required. The session's test PostgreSQL container used trust authentication only on an ephemeral loopback port. The port below is the actually allocated session port; a new container may allocate another port.

## Exact validation commands

Commands ran at repository root unless a working directory is specified. Output redirection records logs outside the repository.

```bash
# Baseline, before test-file edits:
npm test > /tmp/sprint12-baseline.log 2>&1
npm run typecheck > /tmp/sprint12-baseline-typecheck.log 2>&1
npm run build > /tmp/sprint12-baseline-build.log 2>&1
npm run lint --prefix frontend -- --deny-warnings > /tmp/sprint12-baseline-lint.log 2>&1
npm run build --prefix frontend > /tmp/sprint12-baseline-frontend-build.log 2>&1

# Disposable integration infrastructure:
docker desktop start
docker run --detach --rm --name assetstore-sprint12-test -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=regression_test -e POSTGRES_DB=regression_test -p 127.0.0.1::5432 postgres:17-alpine
docker port assetstore-sprint12-test 5432

# New suite, complete workspaces, repeats and CI environment selection:
SPRINT12_TEST_DATABASE_URL=postgresql://regression_test@127.0.0.1:54393/regression_test npx vitest run services/catalog/test/sprint-1-2-regression.spec.ts > /tmp/sprint12-new-initial.log 2>&1
SPRINT12_TEST_DATABASE_URL=postgresql://regression_test@127.0.0.1:54393/regression_test npx vitest run services/catalog/test/sprint-1-2-regression.spec.ts --reporter=json --outputFile=/tmp/sprint12-new.json
SPRINT12_TEST_DATABASE_URL=postgresql://regression_test@127.0.0.1:54393/regression_test npm test > /tmp/sprint12-full.log 2>&1
SPRINT12_TEST_DATABASE_URL=postgresql://regression_test@127.0.0.1:54393/regression_test npx vitest run services/catalog/test/sprint-1-2-regression.spec.ts --sequence.shuffle --sequence.seed=12 --reporter=json --outputFile=/tmp/sprint12-shuffle.json
CI=true DATABASE_URL=postgresql://regression_test@127.0.0.1:54393/regression_test npx vitest run services/catalog/test/sprint-1-2-regression.spec.ts --reporter=json --outputFile=/tmp/sprint12-ci.json

# CI checks:
npm run typecheck:tests -w @assetstore/catalog
npm run typecheck > /tmp/sprint12-typecheck.log 2>&1
npm run build > /tmp/sprint12-build.log 2>&1
npm run lint --prefix frontend -- --deny-warnings
npm run build --prefix frontend
npm ci > /tmp/sprint12-install.log 2>&1
```

The first new-suite run had 31 cases and exposed DEF-REG-02. The final implementation has 32 cases, including DEF-REG-01; the tables above report the final implementation, not intermediate counts.

Each new test then ran independently after the clean install:

```bash
SPRINT12_TEST_DATABASE_URL=postgresql://regression_test@127.0.0.1:54393/regression_test node <<'NODE'
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const cases = JSON.parse(fs.readFileSync('/tmp/sprint12-ci.json', 'utf8')).testResults[0].assertionResults;
let failed = 0;
for (const [index, test] of cases.entries()) {
  const pattern = test.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const output = `/tmp/sprint12-individual-${index}.json`;
  try { execFileSync('npx', ['vitest', 'run', 'services/catalog/test/sprint-1-2-regression.spec.ts', '-t', pattern, '--reporter=json', `--outputFile=${output}`], { stdio: 'pipe' }); } catch {}
  const result = JSON.parse(fs.readFileSync(output, 'utf8'));
  if (result.numPassedTests + result.numFailedTests !== 1) throw Error(`Expected one selected test: ${test.title}`);
  failed += result.numFailedTests;
  if (result.numFailedTests) console.log(`FAIL ${test.title}`);
}
console.log(`Individual results: ${cases.length - failed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
NODE
```

Individual name filters exclude the other cases for each run. All 32 selected cases execute: 30 pass/two fail; those name-filter exclusions are not additional skipped coverage in the full suite.

For Prisma checks, created empty databases:

```bash
docker exec assetstore-sprint12-test createdb -U regression_test regression_test_ci_identity
docker exec assetstore-sprint12-test createdb -U regression_test regression_test_ci_catalog
docker exec assetstore-sprint12-test createdb -U regression_test regression_test_ci_community
docker exec assetstore-sprint12-test createdb -U regression_test regression_test_ci_mailer
```

In each matching services/identity, services/catalog, services/community and services/mailer directory, exported DATABASE_URL as postgresql://regression_test@127.0.0.1:54393/regression_test_ci_identity, .../regression_test_ci_catalog, .../regression_test_ci_community or .../regression_test_ci_mailer, then ran:

```bash
npx prisma validate && npx prisma migrate deploy && npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

The new suite was additionally run in CI mode against the already migrated catalog database, matching CI's public-schema migration-before-tests ordering:

```bash
CI=true DATABASE_URL=postgresql://regression_test@127.0.0.1:54393/regression_test_ci_catalog npx vitest run services/catalog/test/sprint-1-2-regression.spec.ts --reporter=json --outputFile=/tmp/sprint12-ci-after-migrations.json
```

That run also recorded 30 passed, two failed, zero skipped; no schema-isolation or test-infrastructure error occurred.

Docker validation and final review:

```bash
docker build -f services/Dockerfile --build-arg SERVICE=identity -t assetstore-sprint12-identity-test . > /tmp/sprint12-docker-identity.log 2>&1
docker build -f services/Dockerfile --build-arg SERVICE=catalog -t assetstore-sprint12-catalog-test . > /tmp/sprint12-docker-catalog.log 2>&1
docker build -f services/Dockerfile --build-arg SERVICE=community -t assetstore-sprint12-community-test . > /tmp/sprint12-docker-community.log 2>&1
docker build -f frontend/Dockerfile -t assetstore-sprint12-frontend-test frontend > /tmp/sprint12-docker-frontend.log 2>&1
git diff --no-index -- /dev/null services/catalog/test/helpers/regression-data.ts
git diff --no-index -- /dev/null services/catalog/test/sprint-1-2-regression.spec.ts
git diff --check
git status --short --branch
```

No code-coverage percentage was generated because no coverage tooling is configured. Missing browser tests and absent source documents are explicitly reported rather than treated as passes.

## Follow-up validation commands

The follow-up used a fresh disposable PostgreSQL 17 container, created with the infrastructure command above.
Its allocated loopback port was 55246. All commands below completed successfully:

```bash
SPRINT12_TEST_DATABASE_URL=postgresql://regression_test@127.0.0.1:55246/regression_test npx vitest run services/catalog/test/sprint-1-2-regression.spec.ts services/identity/test/us-8-user-delete.spec.ts > /tmp/sprint12-fix-focused.log 2>&1
SPRINT12_TEST_DATABASE_URL=postgresql://regression_test@127.0.0.1:55246/regression_test npm test > /tmp/sprint12-fix-full.log 2>&1
SPRINT12_TEST_DATABASE_URL=postgresql://regression_test@127.0.0.1:55246/regression_test npm test > /tmp/sprint12-fix-full-final.log 2>&1
npm run typecheck > /tmp/sprint12-fix-typecheck.log 2>&1
npm run typecheck:tests -w @assetstore/catalog > /tmp/sprint12-fix-test-typecheck.log 2>&1
npm run build > /tmp/sprint12-fix-build.log 2>&1
npm run lint --prefix frontend -- --deny-warnings > /tmp/sprint12-fix-frontend-lint.log 2>&1
npm run build --prefix frontend > /tmp/sprint12-fix-frontend-build.log 2>&1
```

From `services/catalog`, the exact failing CI command was repeated with CI database discovery enabled:

```bash
CI=true DATABASE_URL=postgresql://regression_test@127.0.0.1:55246/regression_test npm test --if-present > /tmp/sprint12-fix-ci-catalog.log 2>&1
```

Result: seven Node tests and all 73 catalog Vitest cases passed, including all 32 PostgreSQL regressions.
No real e-mails were sent. The existing frontend large-chunk advisory remains. Missing browser tests,
the collection requirement conflict and absent source documents remain limitations, rather than passing coverage.

## Follow-up files and Git scope

The follow-up changes only:

- `services/catalog/src/controllers/asset.controller.ts`
- `services/catalog/src/models/asset.model.ts`
- `services/catalog/test/sprint-1-2-regression.spec.ts`
- `services/identity/src/controllers/user.controller.ts`
- `services/identity/src/models/user.model.ts`
- `services/identity/test/helpers/us8-data.ts`
- `services/identity/test/us-8-user-delete.spec.ts`
- `README.md` (deletion behavior and eligibility documentation)
- `docs/testing/sprint-1-2-regression-report.md`

The user authorized committing these fixes as the next commit on `test/sprint-1-2-regression`.
Pre-existing untracked `.idea/` is excluded. No push, merge, PR or deployment is part of the follow-up.
