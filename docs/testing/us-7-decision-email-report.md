# US-7 decision e-mail test report

Branch: `test/us-7-decision-email`, created from updated `main` (`840ee67`).
Validation date: 2026-12-13. Node 24.15.0, npm 11.12.1, PostgreSQL 17.

## Files and approach

Created:

- `services/community/test/us-7-decision-email.spec.ts`: ten cross-service integration cases.
- `services/community/test/helpers/us7-data.ts`: PostgreSQL isolation, committed migrations, fixtures, persistent snapshots and controlled audit failure.
- `docs/testing/us-7-decision-email-report.md`: scope, commands, results and limitations.

No existing files were modified. Existing `report-emails.spec.ts` exercises community's mailer client directly against a fake event endpoint; mailer tests exercise its own queue and templates separately. Neither executes report rejection through to delivery while checking persistent asset/owner state. The new suite fills that gap without duplicating those isolated contracts or modifying their fixtures.

Four real Express apps run on random loopback ports. Requests execute actual JWT authentication, authorization, report rejection, identity contact lookup, mailer HTTP validation, PostgreSQL queue insertion, rendering and queue processing. Prisma module replacements point to real clients in isolated test schemas. Call-through spies retain production implementations and expose background notification promises for deterministic completion. The existing `fakeMailer()` intercepts delivery at `Mailer.send`; no SMTP client, provider, credentials or real e-mail delivery is used. S3 deletion fails closed through a test double; no asset download or external storage access occurs.

Each run creates four random schemas, applies each service's migrations in order, clears fixture data per case and drops its schemas during teardown. This represents four service databases in one disposable PostgreSQL database; services still communicate through HTTP. Snapshots include all users, sessions, violation rows, assets, tags, relationships, reviews, collections and relevant audit/queue records.

## Coverage

| Scenario | Evidence | Result |
| --- | --- | --- |
| TC-US7-EMAIL-01 | Actual `/api/reports/:id/deny`; correct report-author address, greeting, no-violation decision, reported asset name/reason/link and HTML escaping | Pass |
| TC-US7-EMAIL-02 | Actual owner receives the rejection message; exact recipient set excludes admin/unrelated users; no confirmed violation/deletion/suspension claim; persisted sent records | Pass |
| TC-US7-EMAIL-03 | Full persistent asset/tag/review/collection state unchanged; public catalog response unchanged, including rating 4, two reviews and download count 7; no deletion/storage operation | Pass |
| TC-US7-EMAIL-04 | Active owner has four actual violation rows backed by historical resolved reports; account, role, count, suspension timestamp and sessions remain unchanged | Pass |
| TC-US7-EMAIL-05 | `open -> rejected`, decision admin/date, `reportRejected` audit entry, open/rejected filters and subsequent report retrieval | Pass |
| TC-US7-EMAIL-06 | Unknown UUID, malformed ID, resolved report, rejected report, guest and regular user: conventional 404/409/401/403; no event or mail; full state unchanged | 6 pass |
| TC-US7-EMAIL-08 | A database trigger rejects the audit INSERT after status update; actual transaction rolls back; HTTP 500; no notification generated | Pass |
| TC-US7-EMAIL-07 | Second business rejection gets 409; no extra event, mail, delivery or audit entry | Pass |
| Optional SMTP failure | Documented transport error leaves decision rejected; pending mail retries at +60 seconds; no retry before due time; already delivered letter is not resent | Pass |

TC-01 through TC-05 share one complete successful workflow instead of repeating setup. Including six parameterized unsuccessful cases, this is ten executable tests.

## Baseline and final results

Baseline was executed before creating test files:

| Command/suite | Baseline | Final |
| --- | --- | --- |
| Community | 79 passed, 1 existing expected failure | 89 passed, 1 existing expected failure |
| Mailer | 10 passed | 10 passed |
| Identity | 77 passed, 2 existing skips | Unchanged |
| Catalog | 41 Vitest + 7 Node tests passed | Unchanged |
| Complete `npm test` | 214 passed, 0 failed, 2 skipped, 1 expected failure (217 total) | **224 passed, 0 failed, 2 skipped, 1 expected failure (227 total)** |
| New US-7 suite | Not present | **10 passed, 0 failed, 0 skipped** |

The existing expected failure is the US-10 suspended-user collection-write case. Vitest classifies an expected failure as a successful test in its JSON totals; it is listed separately here. Neither it nor the existing authentication skips was changed.

Every new case passed independently. Normal, repeated full-suite, shuffled-order (seed 7) and CI-environment selection runs passed. No flaky result was observed.

Local CI-equivalent checks passed:

- All backend source typechecks; identity/community/mailer test typechecks (through workspace tests); catalog test typecheck.
- All backend builds, including Prisma client generation; frontend lint with `--deny-warnings`; frontend TypeScript/Vite build.
- Prisma schema validation, migrations on empty databases and schema/migration comparison for identity, catalog, community and mailer; no schema differences.
- Identity, catalog, community and frontend Docker image builds, matching the CI workflow's image jobs. Mailer has no image-build job in this repository.
- Whitespace/diff review. No formatter command or backend lint command is defined in CI.

The frontend build emits its existing large-chunk advisory. Remote GitHub Actions was not executed; no deployment or image push occurred.

## Configuration and limitations

Local runs require an explicit `US7_TEST_DATABASE_URL` pointing to a disposable loopback PostgreSQL database named `us7_test*`, with schema/table/function creation permissions. Application `.env` files are not loaded. Non-loopback hosts, other database names and URL query parameters are rejected. The database suite is explicitly skipped when no test database is configured; existing tests continue to run.

In CI, `CI=true` automatically selects the existing local `DATABASE_URL`; database name `ci` is allowed. The community job already generates all clients and provisions PostgreSQL, so no workflow change is needed. The automatic selection path was exercised locally.

No required backend scenario is left unimplemented. Browser interaction, mailbox receipt/spam classification, real SMTP connectivity and S3 object bytes are outside scope. File/preview metadata and the absence of storage deletion are verified; downloads are deliberately avoided so the download count cannot change.

No US-7 application defect or missing implementation was exposed by these tests. Repository documentation explicitly defines nonblocking notifications and queue retries, supporting the optional failure test; no transaction/retry rule was invented from the Business Model alone. The tests do not promise exactly-once delivery after a worker crash, which is not the duplicate-business-decision scenario.

The mailer deliberately suppresses reserved addresses, including `example.test`, in `services/mailer/src/deliverable.ts`. Synthetic `@us7-mail-fixture.cz` addresses follow the existing mailer-test approach and allow the real recipient filter to execute. The only delivery transport used is in memory. **No real e-mails were sent.**

## Exact validation commands

Executed from the repository root unless a working directory is specified. The container allocated port `53249` for this session; future executions must use the port returned by `docker port`.

```bash
npm ci
npm ci --prefix frontend

# Baseline, before editing test files:
npm test -w @assetstore/community
npm test -w @assetstore/mailer
npm test > /tmp/us7-baseline.log 2>&1

docker desktop start
docker run --detach --rm --name assetstore-us7-test -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=us7_test -e POSTGRES_DB=us7_test -p 127.0.0.1::5432 postgres:17-alpine
docker port assetstore-us7-test 5432

US7_TEST_DATABASE_URL=postgresql://us7_test@127.0.0.1:53249/us7_test npx vitest run services/community/test/us-7-decision-email.spec.ts
US7_TEST_DATABASE_URL=postgresql://us7_test@127.0.0.1:53249/us7_test npx vitest run services/community/test/us-7-decision-email.spec.ts --sequence.shuffle --sequence.seed=7 --reporter=json --outputFile=/tmp/us7-shuffle.json
CI=true DATABASE_URL=postgresql://us7_test@127.0.0.1:53249/us7_test npx vitest run services/community/test/us-7-decision-email.spec.ts --reporter=json --outputFile=/tmp/us7-ci.json
US7_TEST_DATABASE_URL=postgresql://us7_test@127.0.0.1:53249/us7_test npm test > /tmp/us7-full.log 2>&1

npm run typecheck:tests -w @assetstore/community
npm run typecheck:tests -w @assetstore/catalog
npm run typecheck
npm run build
npm run lint --prefix frontend -- --deny-warnings
npm run build --prefix frontend
```

Each new test also ran individually, selected from the JSON report:

```bash
US7_TEST_DATABASE_URL=postgresql://us7_test@127.0.0.1:53249/us7_test node <<'NODE'
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const tests = JSON.parse(fs.readFileSync('/tmp/us7-ci.json', 'utf8')).testResults[0].assertionResults;
for (const [i, test] of tests.entries()) {
  const pattern = test.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const output = `/tmp/us7-individual-${i}.json`;
  execFileSync('npx', ['vitest', 'run', 'services/community/test/us-7-decision-email.spec.ts', '-t', pattern, '--reporter=json', `--outputFile=${output}`], { stdio: 'pipe' });
  const result = JSON.parse(fs.readFileSync(output, 'utf8'));
  if (result.numPassedTests !== 1 || result.numFailedTests !== 0) throw Error('Expected exactly one passing selected test');
  console.log(`PASS ${test.title}`);
}
console.log(`Individual runs: ${tests.length} passed, 0 failed`);
NODE
```

Name filtering excludes the other nine cases in each individual run; all ten selected cases executed successfully.

For schema checks, created four empty test databases:

```bash
docker exec assetstore-us7-test createdb -U us7_test us7_test_ci_identity
docker exec assetstore-us7-test createdb -U us7_test us7_test_ci_catalog
docker exec assetstore-us7-test createdb -U us7_test us7_test_ci_community
docker exec assetstore-us7-test createdb -U us7_test us7_test_ci_mailer
```

In each corresponding `services/identity`, `services/catalog`, `services/community` and `services/mailer` directory, exported `DATABASE_URL` as `postgresql://us7_test@127.0.0.1:53249/us7_test_ci_identity`, `.../us7_test_ci_catalog`, `.../us7_test_ci_community` or `.../us7_test_ci_mailer`, then executed:

```bash
npx prisma validate && npx prisma migrate deploy && npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

Docker and diff checks:

```bash
docker build -f services/Dockerfile --build-arg SERVICE=identity -t assetstore-us7-identity-test . > /tmp/us7-docker-identity.log 2>&1
docker build -f services/Dockerfile --build-arg SERVICE=catalog -t assetstore-us7-catalog-test . > /tmp/us7-docker-catalog.log 2>&1
docker build -f services/Dockerfile --build-arg SERVICE=community -t assetstore-us7-community-test . > /tmp/us7-docker-community.log 2>&1
docker build -f frontend/Dockerfile -t assetstore-us7-frontend-test frontend > /tmp/us7-docker-frontend.log 2>&1
git diff --no-index -- /dev/null services/community/test/helpers/us7-data.ts
git diff --no-index -- /dev/null services/community/test/us-7-decision-email.spec.ts
git diff --check
git status --short --branch
```

Teardown verification returned zero temporary schemas. The disposable container was then stopped and automatically removed:

```bash
docker exec assetstore-us7-test psql -U us7_test -d us7_test -Atc "SELECT count(*) FROM pg_namespace WHERE nspname ~ '^us7_[0-9a-f]{32}_(identity|catalog|community|mailer)$'"
docker stop assetstore-us7-test
```

## Original implementation Git status

No production code, existing tests, dependencies, lockfiles, CI configuration or unrelated functionality was changed. The pre-existing `.idea/` directory remains untouched. Nothing was staged, committed, pushed, merged or submitted as a pull request.

```text
## test/us-7-decision-email
?? .idea/
?? docs/testing/us-7-decision-email-report.md
?? services/community/test/helpers/us7-data.ts
?? services/community/test/us-7-decision-email.spec.ts
```

## PR review follow-up

- Assigned `TC-US7-EMAIL-08` to the audit-write failure case; `TC-US7-EMAIL-06` remains the parameterized unsuccessful-rejection scenario.
- Moved this report from the repository root to `docs/testing/us-7-decision-email-report.md` and updated its path references.
- No production behavior, assertions, dependencies or CI configuration changed. The untracked `.idea/` directory remains untouched; follow-up changes are unstaged and uncommitted.

Validation on 2026-12-13 used a fresh disposable PostgreSQL 17 container on ephemeral loopback port 55655, with the existing in-memory delivery transport. No real e-mails were sent.

```bash
# Baseline before review edits: 10 passed, 0 failed, 0 skipped.
US7_TEST_DATABASE_URL=postgresql://us7_test@127.0.0.1:55655/us7_test npx vitest run services/community/test/us-7-decision-email.spec.ts
# After edits: 224 passed, 0 failed, 2 existing skips, 1 existing expected failure.
US7_TEST_DATABASE_URL=postgresql://us7_test@127.0.0.1:55655/us7_test npm test
# Passed.
npm run typecheck:tests -w @assetstore/community
# CI database selection after edits: 10 passed, 0 failed, 0 skipped.
CI=true DATABASE_URL=postgresql://us7_test@127.0.0.1:55655/us7_test npx vitest run services/community/test/us-7-decision-email.spec.ts
git diff --check
```

Frontend/build/migration checks listed earlier belong to the original implementation validation; they were not repeated for this test-name/documentation-only follow-up. No new remote CI result is claimed.
