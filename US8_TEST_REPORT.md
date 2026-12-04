# US-8 cascade deletion and administrator protection

Branch: `test/us-8-cascade-delete`, based on updated `main` (`d80a2d6`).
Validated locally on 2026-12-04 with Node 24.15.0, npm 11.12.1 and PostgreSQL 17.

## Changes and execution

Created files (no existing files modified):

- `services/identity/test/us-8-cascade-delete.spec.ts`: 11 PostgreSQL-backed HTTP tests.
- `services/identity/test/helpers/us8-postgres.ts`: isolated schemas, migrations, database snapshots and controlled SQL failures.
- `US8_TEST_REPORT.md`: execution instructions, results, findings and limitations.

The existing `us-8-user-delete.spec.ts` already tests three real Express apps communicating over HTTP, using in-memory Prisma doubles. It cannot prove database cascades or transaction rollback. The new suite adds those checks with the existing Prisma, pg, Vitest, JWT and HTTP helpers. Only environment configuration, Prisma client wiring and S3 are substituted; actual database clients, application routes, authorization, controllers, models and internal HTTP calls execute.

Locally, set `US8_TEST_DATABASE_URL` explicitly to a disposable loopback PostgreSQL database whose name begins with `us8_test`. URLs with query parameters are rejected. The database role needs schema, table and function creation privileges. Each run creates three randomly named schemas and applies the committed SQL migrations in order. Tests truncate only those schemas; teardown drops them and closes clients and servers. No application `.env`, real account, production database or AWS credentials are used.

Without a test URL, the new database suite is explicitly skipped. Existing HTTP tests continue to execute. In GitHub CI, `CI=true` automatically selects the existing `DATABASE_URL`; the local database name `ci` is also allowed. The identity CI job therefore executes the new tests without workflow changes. CI schema setup in `public` is untouched. Three isolated schemas in one disposable database represent the service databases; cross-service communication still uses HTTP and there are no cross-service foreign keys.

## Coverage

| Scenario | Added coverage | Result |
| --- | --- | --- |
| TC-US8-01 | Five violation rows linked to accepted reports; suspended list/profile; 204 with empty body; permanent removal; subsequent profile, login, old access-cookie `/me`, and old refresh-cookie rejection | Pass |
| TC-US8-02 | Actual rows before/after: sessions, violations, assets, asset-tag links, reviews, owned collections, links in another user's collection, reports, audit history, shared tags and unrelated users/content; exact S3 removal requests | Pass |
| TC-US8-03 | Another suspended admin and suspended self, each with five violations and dependent content; backend 403; full state unchanged; no file removals | 2 pass |
| TC-US8-04 | Authenticated USER and guest; conventional JSON 403/401; full persistent state unchanged | 2 pass |
| TC-US8-05 | ACTIVE target with five violations rejected with 409; SUSPENDED targets with zero/four violations must also be rejected | 1 pass, 2 fail |
| TC-US8-06 | Cancellation in the suspended-user UI | Not implemented: frontend has no US-8 screen, user-deletion API client, frontend test runner or browser/E2E setup |
| TC-US8-07 | Unknown UUID and repeat deletion of an already deleted account; 404; unrelated state unchanged | Pass |
| TC-US8-08 | Trigger raises a database error during collection deletion, after review deletion: real community transaction rolls back; trigger during catalog asset deletion: expected complete preservation exposes partial deletion | 1 pass, 1 fail |

The successful deletion test combines TC-US8-01 and TC-US8-02 to avoid duplicating a complete cross-service setup. It also checks usernames/status/violation counts in the suspended list and profile. Rendering the violation-history screen is outside backend coverage.

## Deletion and retention rules

Rules come from README's `DELETE /api/users/:id` and internal API sections, the committed schemas/migrations, `UserModel.delete`, `UserContentModel.deleteByUser`, and `deleteAssetsContent`:

- Identity deletes the account, sessions and violation rows; it retains previous audit entries and appends `userDeleted`.
- Catalog deletes owned assets and their asset-tag links, retaining tags and audit entries. Files and previews are removed through storage after the database transaction.
- Community deletes authored reviews, owned collections and their links, and authored open reports. It deletes reviews and collection links concerning deleted assets, plus open/rejected reports about those assets.
- Decided reports filed by the deleted user about surviving assets remain unchanged. Resolved reports about deleted assets retain copied names, owner/author IDs and moderation decisions, with `assetId=null`. These retained historical IDs are intentional, not orphaned foreign keys. Community audit entries remain unchanged.
- Real S3 object persistence is not tested. Storage calls are asserted, using the existing project approach. The current documented behavior logs an S3 deletion failure and still succeeds; whether permanent deletion should instead require verified object removal needs product clarification. The existing suite already covers that best-effort behavior.

## Discovered defects and requirement differences

**DEF-US8-01: deletion does not enforce five confirmed violations.**

Expected: an account below the five-confirmed-violation prerequisite is rejected and all data remains unchanged. Actual: both zero and four violations produce HTTP 204 and delete the suspended account/content. `services/identity/src/controllers/user.controller.ts:65` checks role and suspension only; `services/identity/src/models/user.model.ts:148` repeats role/status validation without checking violations. Two tests remain failing. HTTP 409 is inferred from the existing precondition-error convention; no dedicated insufficient-violations response is documented. Normal suspension logic reaches SUSPENDED at five violations, but the deletion endpoint itself accepts inconsistent/legacy suspended records below that threshold.

**DEF-US8-02: catalog failure leaves already committed community deletions.**

Expected under the requested TC-US8-08 preservation rule: a failed deletion retains the suspended account and its content consistently. Actual: HTTP 502 and the account/assets remain, but the user's reviews, collections and collection links are already gone. `services/identity/src/clients/content.client.ts:18` completes community deletion before catalog deletion at line 21; `services/community/src/models/user-content.model.ts:19` commits its own transaction. There is no cross-service compensation. One test remains failing. README and the existing retry test describe resumable deletion rather than global rollback, so the accepted failure semantics need reconciliation with TC-US8-08. No production fix or distributed-transaction redesign was made.

## Results

- New suite: **8 passed, 3 failed, 0 skipped**, reproduced in normal order, shuffled order (seed 8), CI environment selection, and with every case executed individually. No order-dependent result was observed.
- Full `npm test`: **169 passed, 3 failed, 2 pre-existing skips, 1 pre-existing expected failure** (175 cases). Vitest counts the expected failure as passed in its JSON output; equivalently, 170 runner-accepted passes, 3 failures, 2 skips.
- Identity: 75 passed, 3 failed, 2 skipped. Catalog: 7 Node tests plus 41 Vitest tests passed. Community: 46 passed plus one existing `it.fails` case (DEF-US10-01).
- All-Vitest combined run: 163 runner-counted passes (including the existing expected failure), 3 failures, 2 skips. Catalog's seven Node-runner tests are separate.
- Backend source typechecks, identity/catalog/community test typechecks, backend build, frontend lint with warnings denied, frontend TypeScript/Vite build: passed.
- Prisma validate, migrate deploy against empty databases and schema/migration diff: passed for all three services, no schema differences.
- Identity, catalog, community and frontend Docker image builds: passed locally, without pushing/deploying. Frontend build emits the existing large-chunk advisory.
- Remote CI was not executed. The three new failing assertions will fail identity CI; they are neither skipped nor marked as expected failures.

## Exact validation commands

The disposable container allocated port `64565` for this session; future runs must use the port reported by `docker port` instead. No passwords were required: trust authentication was enabled only for this disposable loopback container.

```bash
docker desktop start
docker run --detach --rm --name assetstore-us8-test -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=us8_test -e POSTGRES_DB=us8_test -p 127.0.0.1::5432 postgres:17-alpine
docker port assetstore-us8-test 5432
npm ci
npm ci --prefix frontend

US8_TEST_DATABASE_URL=postgresql://us8_test@127.0.0.1:64565/us8_test npx vitest run services/identity/test/us-8-cascade-delete.spec.ts
US8_TEST_DATABASE_URL=postgresql://us8_test@127.0.0.1:64565/us8_test npx vitest run services/identity/test/us-8-cascade-delete.spec.ts -t TC-US8-03
US8_TEST_DATABASE_URL=postgresql://us8_test@127.0.0.1:64565/us8_test npx vitest run services/identity/test/us-8-cascade-delete.spec.ts --reporter=json --outputFile=/tmp/us8-repeat.json
US8_TEST_DATABASE_URL=postgresql://us8_test@127.0.0.1:64565/us8_test npx vitest run services/identity/test/us-8-cascade-delete.spec.ts --sequence.shuffle --sequence.seed=8 --reporter=json --outputFile=/tmp/us8-shuffle.json
CI=true DATABASE_URL=postgresql://us8_test@127.0.0.1:64565/us8_test npx vitest run services/identity/test/us-8-cascade-delete.spec.ts --reporter=json --outputFile=/tmp/us8-ci.json
US8_TEST_DATABASE_URL=postgresql://us8_test@127.0.0.1:64565/us8_test npm test
US8_TEST_DATABASE_URL=postgresql://us8_test@127.0.0.1:64565/us8_test npx vitest run --reporter=json --outputFile=/tmp/us8-full-vitest.json
npm run typecheck:auth3
npm run typecheck:tests -w @assetstore/catalog
npm run typecheck
npm run build
npm run lint --prefix frontend -- --deny-warnings
npm run build --prefix frontend

docker exec assetstore-us8-test createdb -U us8_test us8_test_ci_identity
docker exec assetstore-us8-test createdb -U us8_test us8_test_ci_catalog
docker exec assetstore-us8-test createdb -U us8_test us8_test_ci_community
```

In each respective `services/identity`, `services/catalog`, `services/community` directory, the following commands ran with `DATABASE_URL` exported as `postgresql://us8_test@127.0.0.1:64565/us8_test_ci_identity`, `.../us8_test_ci_catalog`, or `.../us8_test_ci_community`:

```bash
npx prisma validate
npx prisma migrate deploy
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

From the repository root:

```bash
docker build -f services/Dockerfile --build-arg SERVICE=identity -t assetstore-us8-identity-test .
docker build -f services/Dockerfile --build-arg SERVICE=catalog -t assetstore-us8-catalog-test .
docker build -f services/Dockerfile --build-arg SERVICE=community -t assetstore-us8-community-test .
docker build -f frontend/Dockerfile -t assetstore-us8-frontend-test frontend
git diff --no-index -- /dev/null services/identity/test/helpers/us8-postgres.ts
git diff --no-index -- /dev/null services/identity/test/us-8-cascade-delete.spec.ts
git diff --check
git status --short --branch
```

Each new test was also selected independently using the exact command below (the JSON file was produced by the CI-selection run above). Non-selected cases are reported as skipped by the name filter; all 11 selected cases executed, with eight passes and the same three failures.

```bash
US8_TEST_DATABASE_URL=postgresql://us8_test@127.0.0.1:64565/us8_test node <<'NODE'
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const suite = fs.readFileSync('/tmp/us8-ci.json', 'utf8');
const tests = JSON.parse(suite).testResults[0].assertionResults;
let failures = 0;
for (const [i, test] of tests.entries()) {
  const pattern = test.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const output = `/tmp/us8-individual-${i}.json`;
  try { execFileSync('npx', ['vitest', 'run', 'services/identity/test/us-8-cascade-delete.spec.ts', '-t', pattern, '--reporter=json', `--outputFile=${output}`], { stdio: 'pipe' }); } catch {}
  const result = JSON.parse(fs.readFileSync(output, 'utf8'));
  if (result.numPassedTests + result.numFailedTests !== 1) throw Error('Expected exactly one selected test');
  failures += result.numFailedTests;
  console.log(`${result.numFailedTests ? 'FAIL' : 'PASS'} ${test.title}`);
}
console.log(`Individual runs: ${tests.length - failures} passed, ${failures} failed`);
process.exitCode = failures ? 1 : 0;
NODE
```

Cleanup verification returned zero temporary schemas. The disposable container was then stopped and automatically removed:

```bash
docker exec assetstore-us8-test psql -U us8_test -d us8_test -Atc "SELECT count(*) FROM pg_namespace WHERE nspname ~ '^us8_[0-9a-f]{32}_(identity|catalog|community)$'"
docker stop assetstore-us8-test
```

Initial sandbox restrictions prevented Prisma cache writes and local socket access; checks were rerun successfully with the necessary execution permissions. No missing service or credential remains blocking validation.

## Final working tree

Only the three task files above are new. No production code, existing tests, dependencies, lockfiles, CI configuration or unrelated functionality was modified. Pre-existing untracked `.idea/` remains untouched. Nothing was staged, committed, pushed, merged or submitted as a pull request.

```text
## test/us-8-cascade-delete
?? .idea/
?? US8_TEST_REPORT.md
?? services/identity/test/helpers/us8-postgres.ts
?? services/identity/test/us-8-cascade-delete.spec.ts
```
