# Accepted Security Risks

Last reviewed: 2026-12-25. Audit source: `npm audit` for root, `server`, and `web` on 2026-12-25 (root: 0 vulnerabilities, web: 0, server: 0 after the fixes below). Re-run `npm audit` in each package before every release and update this file when the status changes.

There are currently no accepted unresolved advisories. The entries below are kept as a record of advisories that affected this project during the 2026-12-25 open-source audit, how they were fixed, and how the fix was verified. Do not re-open them unless a future `npm audit` lists them again.

## GHSA-7589-6fvf-x4pw: Effect `Schema.TemplateLiteral` ReDoS — FIXED via override

- **Status:** Fixed on 2026-12-25. Previously accepted/unresolved on Prisma 7.10.1 (recorded 2026-11-29, reassessed 2026-12-25).
- **Affected dependency path:** `prisma@7.10.1` → `@prisma/config@7.10.1` → `effect@3.20.0` (exact pin). Affected range: Effect `<=3.22.0` (CVE-2026-121707, CWE-1333). Patched in `3.22.1`.
- **Fix:** `server/package.json` now declares an npm override `"effect": "3.22.6"` (the latest patched 3.x release; the 4.x line is a separate major). `npm ls` reports `effect@3.22.6 overridden` under `@prisma/config@7.10.1`.
- **Why this is safe here:** `effect` is only a transitive dependency of the Prisma CLI config loader (`@prisma/config`). It is a `devDependency`-only path (`prisma` CLI), is absent from `npm ls --omit=dev`, and no production source file imports `effect`. The override stays within the same Effect 3.x major line that `@prisma/config@7.10.1` was built against.
- **Verification (2026-12-25):** `npm audit --prefix server` reports 0 vulnerabilities; `prisma generate`, `prisma validate` ("schema is valid"), and `npm run build` (`tsc`, emits `dist/index.js`) all pass. `prisma format` was run during testing and its whitespace-only reformatting of `schema.prisma` was reverted, so the schema is unchanged.
- **Note on Prisma 8:** Prisma `8.0.1` (first stable Prisma 8, 2026-12-22) is a new platform CLI (`contract emit`, `orm` config sections) and there is no `@prisma/client@8.0.1`/`@prisma/adapter-pg@8.0.1`; migrating to it remains a separate platform project and is no longer required to clear this advisory.

## GHSA-f763-mv98-7rv9: mysql2 SQL injection (`NO_BACKSLASH_ESCAPES`) — FIXED via override

- **Status:** Fixed on 2026-12-25.
- **Affected dependency path:** `prisma@7.10.1` → `mysql2@3.24.4` (exact pin; affected `<=3.24.6`, CVSS 7.4, CWE-89).
- **Fix:** `server/package.json` now declares `"mysql2": "3.27.0"` in `overrides`. `npm ls` reports `mysql2@3.27.0 overridden` under `prisma@7.10.1`.
- **Why this is safe here:** Myat-Kaung uses PostgreSQL via `@prisma/adapter-pg`; `mysql2` is only a transitive dependency of the Prisma CLI, is absent from `npm ls --omit=dev`, and no production source file imports `mysql2`. The override stays within the mysql2 3.x line.
- **Verification (2026-12-25):** Same checks as above — audit 0, generate/validate/build pass.

## GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f: cross-spawn command/argument injection on Windows — FIXED

- **Status:** Fixed on 2026-12-25 via non-breaking `npm audit fix` in `server` (`cross-spawn 7.0.6 → 7.1.2`). No `--force` was used.
- **Verification:** `npm audit --prefix server` no longer lists `cross-spawn`.

## GHSA-rfgr-cjwv-66j6: node-semver ReDoS in range parsing — FIXED

- **Status:** Fixed on 2026-12-25 via the same non-breaking `npm audit fix` in `server` (`semver 7.7.4 → 7.8.6`). No `--force` was used.
- **Verification:** `npm audit --prefix server` no longer lists `semver`.

## Test coverage note

Server unit tests were run on 2026-12-25 without a database: 44 of 50 passed. The 6 failures were environment-related, not caused by the overrides: three files require `DATABASE_URL`/`TEST_DATABASE_URL` at import time (they pass when those variables are set), one imports the web app's `xlsx` module (needs `web` dependencies installed), and one receipt-file test needs hard-link support in the sandbox temp directory (`EPERM`). The full integration suite still needs to be run against a disposable `myat_kaung_test` PostgreSQL database before tagging a release (step 3 below); the sandbox could not reach the local PostgreSQL server on port 5432.

## Release gate

Before tagging a public release:

1. Run `npm audit` in root, `server`, and `web` (use `npm.cmd` on Windows if `npm.ps1` is blocked by execution policy) and record the results. Expected on 2026-12-25: all zero.
2. Confirm every remaining advisory is either fixed or listed in this file with an up-to-date decision.
3. Confirm the server test suite passes against a disposable `myat_kaung_test` database. Never run tests against a production database.
4. Regenerate `docs/DEPENDENCY-LICENSES.csv` and `RELEASE-MANIFEST.json` in the public-release copy from the final lockfiles (see `scripts/regen-release-metadata.mjs`).
