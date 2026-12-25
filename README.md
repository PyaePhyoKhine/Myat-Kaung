# Myat-Kaung

မြတ်ကောင်းသည် အဝယ်၊ အရောင်း၊ လက်ကျန်နှင့် နှစ်ဖက်စာရင်းသွင်းခြင်းတို့အတွက် ဆိုင်စာရင်းကိုင် Web Application ဖြစ်ပါသည်။

[မြန်မာလို စတင်အသုံးပြုနည်း](docs/GETTING-STARTED.my.md) · [လိုင်စင်](LICENSE) · [ပါဝင်ကူညီရန်](CONTRIBUTING.md) · [ဖြန့်ချိရန် လမ်းညွှန်](docs/RELEASE.my.md)

ဤ project ၏ မူရင်း code ကို GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later) ဖြင့် ဖြန့်ချိရန် သတ်မှတ်ထားပါသည်။ အသေးစိတ်ကို LICENSE တွင် ဖတ်ရှုပါ။ ပြင်ဆင်ထားသော version ကို ဖြန့်ဝေခြင်း သို့မဟုတ် ကွန်ရက်မှတစ်ဆင့် အသုံးပြုခွင့်ပေးခြင်းအတွက် လိုင်စင်ပါ သက်ဆိုင်ရာ စည်းကမ်းများကို လိုက်နာရပါမည်။

Shop accounting for purchases, sales, stock, and double-entry journals. The API is `server`. The web app is `web`. Production hosting uses the multi-stage `Containerfile` (api, migrate, web) and `deploy/Caddyfile` as a reverse proxy in front of the API.

## Required software

- Node.js
- npm
- PostgreSQL, including `pg_dump` and `pg_restore` (also installed in the api image via `postgresql-client`)

The backup code looks for those PostgreSQL tools on `PATH`, then under `Program Files\PostgreSQL\<version>\bin` on Windows.

## Directory layout

- `server` — Express API. Production start must use this directory as the working directory.
- `web` — Vite React application.
- `Containerfile` — builds `api`, `migrate`, and `web` image targets.
- `deploy/Caddyfile` — Caddy reverse proxy for HTTPS and `/api` routing.
- `server/prisma/schema.prisma` — Prisma schema.
- `server/prisma/migrations` — thirteen migration directories.
- `server/.env.example` — variable names only. Do not treat its placeholder text as a real secret.
- `docs/MIGRATION.my.md` — migration order and startup behavior.

## Install

From the repository root, the project install script is:

```bash
npm run install:all
```

That runs `npm install` in `server` and `web`. Each directory has its own `package-lock.json`. To install exactly those lockfiles without changing them:

```bash
npm ci --prefix server
npm ci --prefix web
```

## Environment variables

Put these in `server/.env`. Do not commit real values.

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL URL for the application database. Prisma reads it from `server/prisma.config.ts`. |
| `JWT_SECRET` | Yes | Signs login tokens. Registration and login fail without it. |
| `PORT` | No | API port. Defaults to `4000`. Do not publish this port on the public internet; put Caddy (or another reverse proxy) in front. |
| `WEB_ORIGIN` | No | Comma-separated browser origins allowed by CORS. When unset, the API reflects the request origin. |
| `TEST_DATABASE_URL` | Tests only | Used by `npm test`. It must name `myat_kaung_test` on local port `5432`. It is not used to start the API. |
| `TRUST_PROXY` | No | Express `trust proxy` hop count. Set to `1` when Caddy (or another reverse proxy) is in front. |
| `BACKUP_DIR` | No | Absolute directory for `pg_dump` files. Defaults to `server/var/backups` (server package root), not `process.cwd()`. |
| `BACKUP_KEEP` | No | How many `backup_*` dumps (and separately how many `prerestore_*` dumps) to keep. Defaults to `14`. |

Example shape, with no real password:

```text
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/myat_kaung?schema=public"
TEST_DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/myat_kaung_test?schema=public"
JWT_SECRET="replace-with-a-long-random-string-32chars-min"
PORT=4000
WEB_ORIGIN="http://localhost:5173"
TRUST_PROXY=1
```

## Database prerequisites

Create an empty PostgreSQL database before deploying migrations. This repository does not create that database. Point `DATABASE_URL` at it. Do not point a fresh deployment at `myat_kaung_test`. That database is reserved for tests.

## Tests

1. Create an empty PostgreSQL database named `myat_kaung_test` on local port `5432`.
2. Set `TEST_DATABASE_URL` (and a non-test `DATABASE_URL`) in `server/.env` or the shell. The host must be `localhost` or `127.0.0.1`, and the database name must be exactly `myat_kaung_test`.
3. From `server`, run `npm test`. The `pretest` script runs `prisma migrate deploy` against `TEST_DATABASE_URL` only. The suite then runs every `src/**/*.test.ts` file with concurrency `1`.

```bash
cd server
export TEST_DATABASE_URL="postgresql://USER:PASSWORD@127.0.0.1:5432/myat_kaung_test?schema=public"
export JWT_SECRET="replace-with-a-long-random-string-32chars-min"
npm test
```

Web unit tests: `cd web && npm test` (Vitest).

## Prisma Client

From `server`:

```bash
npx prisma generate
```

The root-level equivalent is `npm run db:generate --prefix server`.

## Migrations

Deploy from `server`:

```bash
npx prisma migrate deploy
```

From the repository root, `npm run db:migrate` runs that same command. Check status with `npx prisma migrate status` inside `server`, or `npm run db:migrate:status` from the root.

Container deployments can run the `migrate` image target (same `Containerfile`, stage `migrate`). Its command is `npx prisma migrate deploy`. It keeps the Prisma CLI (dependencies are not pruned). Run it against the application database before starting or replacing the `api` container.

`prisma migrate deploy` applies these directories in order:

1. `20251127000000_init`
2. `20251127130000_fifo_opening_stock`
3. `20251127140000_min_qty_shop_setting`
4. `20251127150000_cash_returns_adjustments`
5. `20261128043000_opening_stock_qty_base`
6. `20261128043100_seed_chart_if_missing`
7. `20261201162300_expense_receipt_status_sha256`
8. `20261203120000_user_token_version`
9. `20261203130000_audit_log_user_set_null`
10. `20261203140000_check_constraints`
11. `20261216023306_add_line_book_order`
12. `20261221120000_shop_settings_loans_cash`
13. `20261223010000_loan_buyer`

Do not use `npm run db:push` or `prisma db push` for deployment. Details of each migration are in `docs/MIGRATION.my.md`. Before deploying `check_constraints`, run the read-only queries in `docs/CHECK-PRECHECK.sql` on the target database.

The sixth migration inserts missing chart accounts, the four seed locations, and the default cash account. Startup does not rebuild journals and does not replay FIFO. Startup only checks those four location ids and inserts a location when its id is missing.

## First administrator

Start the API, then open the web login page. `GET /api/auth/setup` returns `{ "needsSetup": true }` when the database has no users. The login page then shows registration.

`POST /api/auth/register` accepts JSON `{ "email", "password", "name" }`. `name` is optional. This creates the first user with role `ADMIN` only while the user table is empty. The password must be 8 to 200 characters and must not be the same as the email. If a user already exists, the endpoint refuses public registration.

## Containers

Build the three targets from the repository root:

```bash
podman build -f Containerfile --target api -t myat-kaung-api .
podman build -f Containerfile --target migrate -t myat-kaung-migrate .
podman build -f Containerfile --target web -t myat-kaung-web .
```

- `api` — Node production server on port `4000`, runs as `USER node`, includes `postgresql-client` (`ARG PG_MAJOR`, default `16`) for backup/restore. Volumes: `/app/server/var/backups`, `/app/server/var/receipts`, `/app/server/var/receipts-staging`.
- `migrate` — one-shot `npx prisma migrate deploy` (Prisma CLI present; not pruned).
- `web` — Caddy serving `web/dist` with `deploy/Caddyfile`.

Do not publish the API container's port `4000` to the public internet. Only the web/Caddy container should accept public HTTP/HTTPS; it reverse-proxies `/api` (and `/ready`) to the API on the private network. Set `TRUST_PROXY=1` on the API when it sits behind Caddy.

Caddy needs a persistent `/data` volume so TLS certificates survive container recreation.

## Production API (without containers)

From the repository root:

```bash
npm run build --prefix server
npm start --prefix server
```

`npm run build --prefix server` runs `prisma generate` before `tsc`, because a fresh `npm ci` does not generate the Prisma Client (`@prisma/client` has no `Prisma` export until generation runs). `prisma.config.ts` reads `DATABASE_URL` via `env()`, so set `DATABASE_URL` (in `server/.env` or the shell) before building. A dummy URL such as `postgresql://build:build@127.0.0.1:5432/build` is sufficient for generation alone; no database connection is opened. The `Containerfile` api-build stage does the same (`db:generate` with a dummy `DATABASE_URL`, then `build`).

`npm start --prefix server` runs `node dist/index.js` with the working directory set to `server`. If you start `node dist/index.js` yourself, run it from `server`. Receipt and backup paths default under that package root (`server/var/...`) unless `BACKUP_DIR` is set.

Development uses `npm run dev:api`, which is `tsx watch`. That is not the production start command.

`GET /health` reports that the process is up (internal checks). Caddy does not expose `/health` publicly. `GET /ready` returns 200 after the seed-location check and is proxied by Caddy. Neither request replays accounting history.

## Production web

Build the web app from the repository root:

```bash
npm run build --prefix web
```

Vite writes the files to `web/dist`. The API does not serve those files. The browser calls relative `/api/...` paths.

In development, `npm run dev:web` proxies `/api` from port `5173` to `http://127.0.0.1:4000`. `npm run preview --prefix web` serves the production build on port `4173` and does not configure that proxy.

In production, use the `web` image (Caddy) with `deploy/Caddyfile`: it serves the static build, reverse-proxies `/api/*` and `/ready` to `myat-kaung-api:4000`, and sets `X-Content-Type-Options`, `X-Frame-Options`, and `Referrer-Policy` headers.

## Receipt files

When the API working directory is `server`, receipt bytes are stored in:

- `server/var/receipts`
- `server/var/receipts-staging`

The API creates a directory when a receipt is saved. PostgreSQL custom dumps do not contain these files. In the api container these paths are named volumes under `/app/server/var/...`.

## Backup

Keep database dumps and receipt copies together as one backup, stored outside the application source tree when possible.

1. Create a PostgreSQL custom-format dump of the application database. The admin API does this with `POST /api/backup` and JSON `{ "confirm": true }`. It runs `pg_dump --format=custom` and writes under `BACKUP_DIR` (default `server/var/backups`) as `backup_YYYYMMDDTHHMMSSZ.dump`. The same dump can be made with `pg_dump --format=custom --file <outside-path>.dump` using `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`, and `PGPASSWORD` in the environment. Do not put the password in the command text.
2. Copy `server/var/receipts` and `server/var/receipts-staging` into the same backup location. An empty directory is still part of the backup.

The dump does not include receipt files. Restoring only the dump leaves receipt bytes behind.

## Restore

Practice on a new empty database that is not `myat_kaung`, `myat_kaung_test`, or `myat_kaung_restore_check`.

1. Create that empty database.
2. Restore the custom dump into it with `pg_restore --dbname <disposable-database> --exit-on-error <dump-file>`. Do not add `--clean` unless you intend to drop objects already in that database.
3. Copy the receipt directories that were saved with that same dump back to `server/var/receipts` and `server/var/receipts-staging` only for the server you intend to run against the restored database. Stop writes to those directories before replacing them.
4. Point a disposable `DATABASE_URL` at the restored database and check `SELECT current_database()` before starting an API against it.

The in-app restore route is `POST /api/backup/restore` with JSON `{ "confirm": "RESTORE", "file": "backup_YYYYMMDDTHHMMSSZ.dump" }`. The file must already be in the backup directory. Before restore, the API writes a `prerestore_...dump` of the current database; if that fails, restore does not run. The route then runs `pg_restore --clean --if-exists` against the database in `DATABASE_URL`. That is destructive to the selected database, and it does not restore receipt files. Do not use it against a database you need to keep. Test it only against a separate disposable database.

## Dependency licenses

[Dependency license inventory](docs/DEPENDENCY-LICENSES.csv) is generated from the three lockfiles. Consult each package for its full license and attribution notices.
