# US-4 suspended-user review restriction

Branch: `test/us-4-suspended-user-review`.
Base SHA: `840ee679efb30364e3c7c2de1a3185e4c42b5674` (updated `main` and `origin/main`, with no additional local commits).

## Changes

- Modified `services/community/test/us-4-review-validation.spec.ts` only; reused its HTTP helpers, JWT signing, fixtures, Prisma double and external-service doubles.
- Strengthened existing TC-US4-09 to cover TC-US4-SUSP-01/02 with two existing reviews (3 and 5), an unrelated active owner, valid authentication and a valid new-review payload. Verifies the suspension-specific 403, no datastore write, no new review, identical existing reviews/public listing, unchanged asset fixture and unchanged suspended status.
- Added TC-US4-SUSP-04: the same cookie first creates a review on a separate control asset while ACTIVE, then is refused on the target asset after suspension. This avoids an ownership or duplicate-review rejection and checks a fresh account-status lookup for the authenticated subject.
- Extended existing TC-US4-08 for TC-US4-SUSP-03: active reviewers produce ratings 3, 5 and 5; count increases from 2 to 3, average changes from 4.0 to 4.3 (13/3 rounded to one decimal), and the new author/rating/comment and public list are checked. Existing TC-US4-01 continues to cover author, creation timestamp and successful review creation.
- Created this report. No production code, existing mocks' behavior, dependencies, CI configuration or other User Stories were changed. No existing test was skipped or disabled.

## Actual results

Both suspended-account cases returned **HTTP 403** with exactly:

```json
{"error":"User account is suspended."}
```

Target review count remained **2**, average remained **4.0**, both existing review rows/list entries remained unchanged, and no target review by the suspended user was added. The datastore's `review.create` spy was never called during the denied request. The status client was queried exactly once with the authenticated reviewer's ID. Asset and suspended-account fixtures remained identical. The active regression returned **201**, with **3 reviews / average 4.3** after the third review.

| Suite | Baseline before edits | Final |
| --- | --- | --- |
| US-4 API suite | 18 passed | **19 passed, 0 failed, 0 skipped** |
| Community | 79 passed + 1 existing expected failure | 80 passed + 1 existing expected failure |
| Identity/authentication | 77 passed, 2 existing skips | Unchanged |
| Catalog | 41 Vitest + 7 Node tests passed | Unchanged |
| Mailer | 10 passed | Unchanged |
| Complete `npm test` | 214 passed, 0 failed, 2 skipped, 1 expected failure (217 cases) | **215 passed, 0 failed, 2 skipped, 1 expected failure (218 cases)** |

The existing expected failure is the US-10 suspended-user collection-write case. Vitest counts an expected failure as a successful test in its JSON totals; it is listed separately here. The existing identity skips were not changed.

Each changed/new scenario passed independently. The whole US-4 suite also passed normally, in shuffled order (seed 4), in the full workspace run and under `CI=true`. Name-filtered individual runs exclude the other 18 cases; those exclusions are not new suite skips.

Backend and test typechecks, backend builds, frontend lint with warnings denied, frontend TypeScript/Vite build, and all four Prisma schema validations passed locally. The frontend build retains its existing large-chunk advisory. CI has no separate formatter or backend lint command.

No application defect or blocker was found. Remote GitHub Actions was not executed. Database migration/deployment, schema-to-live-database comparison and Docker-image jobs were not rerun for this test-only change; schemas, migrations and Dockerfiles are unchanged. No database or external service was needed for these API tests.

## Scope and limits

All four requested scenarios are covered at the existing suite's API-test level. Real Express routing, cookie parsing, JWT verification, the controller's suspension check and ReviewModel execute. The suspension check itself is not mocked: `IdentityClient.status` supplies current external account data from the existing fixture, and the real controller decides whether to return 403.

The database and external identity/catalog clients remain in-memory doubles. ReviewModel reads and public review GETs verify the double's stored rows; they do **not** prove PostgreSQL persistence, constraints or a real identity-to-community HTTP exchange. Asset comparison covers the existing summary fixture fields (ID, name, owner and type), not all catalog columns or file bytes. A new SQL integration harness was intentionally not added to this focused extension.

The documented authentication contract permits an access JWT to remain valid for up to 15 minutes after suspension, while refresh sessions are revoked (`README.md`, user violations; `UserModel.addViolation`). Testing the same previously accepted cookie therefore correctly expects 403 from the current status check. The suspension transaction and refresh-token revocation are outside these tests.

Fixtures and mocks reset per test; all data is in memory. No production data, local credentials, database configuration or e-mail transport is used. **No real e-mails were sent.**

## Exact validation commands

Run from the repository root with the existing locked dependencies installed (Node 24.15.0 / npm 11.12.1 in this session):

```bash
# Baseline before modifying tests:
npx vitest run services/community/test/us-4-review-validation.spec.ts
npm test > /tmp/us4-suspended-baseline.log 2>&1

# Final suite and independently selected cases:
npx vitest run services/community/test/us-4-review-validation.spec.ts
npx vitest run services/community/test/us-4-review-validation.spec.ts -t 'TC-US4-09'
npx vitest run services/community/test/us-4-review-validation.spec.ts -t 'TC-US4-SUSP-04'
npx vitest run services/community/test/us-4-review-validation.spec.ts -t 'TC-US4-08'
npx vitest run services/community/test/us-4-review-validation.spec.ts --sequence.shuffle --sequence.seed=4
CI=true npx vitest run services/community/test/us-4-review-validation.spec.ts
npm test > /tmp/us4-suspended-full.log 2>&1

npm run typecheck:tests -w @assetstore/community
npm run typecheck:tests -w @assetstore/catalog
npm run typecheck
npm run build
npm run lint --prefix frontend -- --deny-warnings
npm run build --prefix frontend
git diff --check
git diff -- services/community/test/us-4-review-validation.spec.ts
git status --short --branch
```

In each of `services/identity`, `services/catalog`, `services/community` and `services/mailer`, ran schema validation with an inert URL; validation does not connect to a database:

```bash
DATABASE_URL=postgresql://unused@127.0.0.1:1/us4_test_unused npx prisma validate
```

## PR review follow-up

Moved this report to `docs/testing/us-4-suspended-review-report.md` and removed local IDE and working-directory details. This follow-up changes documentation only; production code, tests, dependencies and CI configuration remain unchanged. The validation results above describe the original test implementation.

Follow-up validation on 2026-12-13: `npx vitest run services/community/test/us-4-review-validation.spec.ts` passed all 19 tests (zero failed or skipped). Diff whitespace checks passed. The full suite, builds and remote CI were not rerun for this documentation-only follow-up. Changes remain unstaged and uncommitted.
