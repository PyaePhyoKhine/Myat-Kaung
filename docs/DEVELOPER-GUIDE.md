# Developer လမ်းညွှန် · Developer guide

ဤလမ်းညွှန်သည် code ကို ဖတ်ရှုပြင်ဆင်လိုသော developer များအတွက်ဖြစ်ပါသည်။ ပါဝင်ကူညီခြင်း၏ အထွေထွေ စည်းမျဉ်းများကို root [CONTRIBUTING](../CONTRIBUTING.md) တွင် ကြည့်ပါ။ လုံခြုံရေး မူဝါဒကို [SECURITY](../SECURITY.md) တွင် ကြည့်ပါ။

This guide is for developers who want to read and change the code. For general contribution rules, see the root [CONTRIBUTING](../CONTRIBUTING.md). For the security policy, see [SECURITY](../SECURITY.md).

## Project ဖွဲ့စည်းပုံ · Project structure

| Path | အကြောင်းအရာ · Contents |
| --- | --- |
| `server/` | Express API (TypeScript)။ Production start သည် ဤဖိုဒါကို working directory အဖြစ် သုံးရပါမည်။ / Express API (TypeScript). Production start must use this folder as the working directory. |
| `server/src/routes/` | Route တစ်ခုချင်းစီ — `auth`, `users`, `suppliers`, `buyers`, `customers`, `items`, `purchases`, `sales`, `stock`, `inventory`, `reports`, `audit`, `printLayout`, `accounting`, `home`, `openingStock`, `backup`, `shopSettings`, `returns`, `cash`, `loans`။ / One router per area. |
| `server/src/lib/` | Prisma client၊ accounting/FIFO logic၊ audit log၊ shop settings နှင့် အသုံးဝင်သော helper များ။ / Prisma client, accounting/FIFO logic, audit log, shop settings and helpers. |
| `server/src/middleware/` | Auth (`requireAuth`, `requireAdmin`, `requireModule`) နှင့် error handling။ / Auth and error handling. |
| `server/prisma/schema.prisma` | Prisma schema — တစ်ခုတည်းသော အရင်းအမြစ်။ / The single source of truth for the schema. |
| `server/prisma/migrations/` | Migration ၁၆ ခု — အသေးစိတ်ကို [Migration လမ်းညွှန်](MIGRATION.my.md) တွင် ကြည့်ပါ။ / Sixteen migrations — see the [Migration guide](MIGRATION.my.md). |
| `web/` | Vite + React web application။ / Vite + React web app. |
| `web/src/pages/` | စာမျက်နှာတစ်ခုချင်းစီ (ဥပမာ `SalesEntryPage`, `PurchasesEntryPage`, `StockPage`, `ReportsPage`)။ / One page component per screen. |
| `web/src/pages/accounting/` | `AccountsPage`, `JournalPage`, `LedgerPage`, `StatementsPage` (trial balance / profit & loss / balance sheet)။ / Accounting pages. |
| `web/src/components/` | Line grid၊ voucher၊ payment နှင့် UI component များ။ / Line grids, voucher, payment and UI components. |
| `web/src/layout/` | `AppLayout` (ribbon မီနူး) နှင့် `AccountingLayout`။ / Ribbon menu layout and accounting layout. |
| `web/src/auth/` | `roles.ts` (ADMIN / ENTRY / READ_ONLY)၊ `access.ts` (module ခွင့်ပြုချက်များ)၊ `AuthContext`။ / Roles, module access and auth context. |
| `Containerfile` | `api`, `migrate`, `web` image target သုံးခု။ / Three image targets. |
| `deploy/Caddyfile` | HTTPS နှင့် `/api` routing အတွက် Caddy reverse proxy။ / Caddy reverse proxy for HTTPS and `/api` routing. |
| `scripts/` | Setup/install script များ။ / Setup and install scripts. |

## စတင်ရန် · Getting set up

### အလွယ်ဆုံး နည်းလမ်း — Root မှ `npm run setup` · Easiest way — `npm run setup` from the root

Repository root (`package.json` ရှိသောနေရာ) တွင် အောက်ပါ command ကို run ပါ။ PostgreSQL ကို အရင် install လုပ်ထားပြီး `127.0.0.1:5432` မှာ service run နေရပါမည်။ / Run this command from the repository root (where `package.json` is). PostgreSQL must already be installed and running on `127.0.0.1:5432`.

```bash
npm run setup
```

`scripts/setup.mjs` က Node/npm version စစ်ခြင်း၊ PostgreSQL port စစ်ခြင်း၊ `server`/`web` အတွက် `npm ci`၊ `server/.env` မရှိပါက အသစ်ဖန်တီးခြင်း (ရှိပြီးသားဖိုင်ကို မပြင်ပါ)၊ `myat_kaung` database မရှိပါက ဖန်တီးခြင်း၊ Prisma generate + `prisma migrate deploy` နှင့် API (`http://127.0.0.1:4000`) / Web (`http://localhost:5173`) စတင်ခြင်းတို့ကို လုပ်ပေးပါသည်။ `Ctrl+C` နှိပ်လျှင် နှစ်ခုလုံး ရပ်ပါသည်။ / `scripts/setup.mjs` checks the Node/npm version and the PostgreSQL port, runs `npm ci` for `server`/`web`, creates `server/.env` if missing (never modifies an existing one), creates the `myat_kaung` database if missing, runs Prisma generate + `prisma migrate deploy`, then starts the API (`http://127.0.0.1:4000`) and Web (`http://localhost:5173`). Press `Ctrl+C` to stop both.

### လက်စစ် နည်းလမ်း · Manual way

```bash
npm ci --prefix server
npm ci --prefix web
npm run db:generate --prefix server
npm run db:migrate
npm run dev:all
```

`server/.env` ကို `server/.env.example` မှ ကူးပြီး ကိုယ်ပိုင် `DATABASE_URL` နှင့် `JWT_SECRET` (အနည်းဆုံး ၃၂ လုံး) ကို ဖြည့်ပါ။ Web ကို `http://localhost:5173` တွင် ဖွင့်ပါ — `npm run dev:web` က `/api` ကို port `4000` သို့ proxy လုပ်ပါသည်။

Copy `server/.env.example` to `server/.env` and fill in your own `DATABASE_URL` and `JWT_SECRET` (at least 32 characters). Open the web app at `http://localhost:5173` — `npm run dev:web` proxies `/api` to port `4000`.

## လုပ်ဆောင်နိုင်သော Scripts · Available scripts

Root (`package.json`):

| Script | အလုပ် · Action |
| --- | --- |
| `npm run setup` | Project setup script (`scripts/setup.mjs`)။ / Project setup script. |
| `npm run install:all` | `server` နှင့် `web` တို့တွင် `npm install` run ပါသည်။ / Runs `npm install` in `server` and `web`. |
| `npm run dev:all` | API (`tsx watch`) နှင့် web (Vite) ကို တစ်ပြိုင်နက် run ပါသည် (`concurrently`)။ / Runs API and web together. |
| `npm run dev:api` / `npm run dev:web` | သီးခြား dev server များ။ / Individual dev servers. |
| `npm run build` | Server နှင့် web production build နှစ်ခုစလုံး။ / Builds both server and web for production. |
| `npm test` | Server integration test များနှင့် web unit test များ နှစ်ခုစလုံး။ / Runs server integration tests and web unit tests. |
| `npm run db:migrate` | `server` ထဲတွင် `prisma migrate deploy` run ပါသည်။ / Runs `prisma migrate deploy` in `server`. |
| `npm run db:migrate:status` | Migration အခြေအနေ စစ်ဆေးရန်။ / Check migration status. |
| `npm run db:generate` | Prisma Client ထုတ်ယူရန် (`--prefix server`)။ / Generate the Prisma Client. |
| `npm run db:studio` | Prisma Studio ဖွင့်ရန်။ / Open Prisma Studio. |

Server (`server/package.json`) နှင့် Web (`web/package.json`) တို့တွင်လည်း သူ့ package အတွက် `dev`, `build`, `test` script များ ရှိပါသည်။

The `server` and `web` packages each have their own `dev`, `build` and `test` scripts.

## စမ်းသပ်ခြင်း · Testing

- **Server** — `cd server && npm test`။ `pretest` က `TEST_DATABASE_URL` ပေါ်မှာသာ `prisma migrate deploy` လုပ်ပါသည်။ Host သည် `localhost`/`127.0.0.1`၊ port `5432`၊ database အမည် `myat_kaung_test` အတိအကျ ဖြစ်ရပါမည်။ Test များသည် `src/**/*.test.ts` ဖိုင်အားလုံးကို concurrency `1` ဖြင့် run ပါသည်။ / **Server** — `cd server && npm test`. The `pretest` step runs `prisma migrate deploy` against `TEST_DATABASE_URL` only (host `localhost`/`127.0.0.1`, port `5432`, database exactly `myat_kaung_test`). Tests run every `src/**/*.test.ts` file with concurrency `1`.
- **Web** — `cd web && npm test` (Vitest)။ / **Web** — `cd web && npm test` (Vitest).
- Server test သည် `assignDisposableDatabase()` ခေါ်မှသာ receipt column SQL ကို သုံးပါသည် — ၎င်းသည် test database အတွက်သာ ဖြစ်ပြီး production deployment မဟုတ်ပါ။ Receipt ကော်လံများကို migration ၇ ခုမြောက်ကသာ တင်ပါ။ / Server tests use the receipt-column SQL only after calling `assignDisposableDatabase()` — that is for the test database only, not production. Receipt columns are created only by the seventh migration.

## Migration ရေးသားခြင်း · Writing migrations

1. Schema ကို `server/prisma/schema.prisma` တွင် ပြင်ပါ။ / Change the schema in `server/prisma/schema.prisma`.
2. Migration အသစ် ဖန်တီးပြီး အစဉ်ကို စစ်ပါ။ Production တွင် `prisma migrate deploy` သာသုံးပါ — `db push` ကို မသုံးပါနှင့်။ / Create a new migration and check the order. In production use only `prisma migrate deploy` — never `db push`.
3. Migration တစ်ခုချင်းစီ၏ အသေးစိတ်နှင့် စည်းမျဉ်းများကို [Migration လမ်းညွှန်](MIGRATION.my.md) တွင် မှတ်တမ်းတင်ပါ။ / Document each migration in the [Migration guide](MIGRATION.my.md).
4. ငွေကြေးသည် `DECIMAL(18,2)`၊ အရေအတွက်သည် `DECIMAL(18,6)` ဖြစ်သည်။ Floating point သို့ မပြောင်းပါနှင့်။ / Money is `DECIMAL(18,2)`; quantities are `DECIMAL(18,6)`. Never convert to floating point.
5. `check_constraints` ကဲ့သို့သော ကန့်သတ်ချက်မတင်မီ `docs/CHECK-PRECHECK.sql` ကို run ပါ။ / Run `docs/CHECK-PRECHECK.sql` before deploying constraints such as `check_constraints`.

## Server စဖွင့်ပုံ · Server startup behaviour

- `server/src/index.ts` သည် `JWT_SECRET` ကို စစ်ဆေးပြီး (အနည်းဆုံး ၃၂ လုံး၊ `change-me` မပါရ)၊ `ensureInventoryLocations()` ကိုသာ run ပါသည်။ ဂျာနယ်ကို ပြန်မတည်ဆောက်ပါ၊ FIFO ကို ပြန်မကစားပါ၊ Accounting Sync ကို မခေါ်ပါ။ / `server/src/index.ts` checks `JWT_SECRET` (at least 32 characters, no `change-me`) and runs only `ensureInventoryLocations()`. It does not rebuild journals, replay FIFO, or call Accounting Sync.
- Seed ဂိုဒေါင်လေးခု (`loc_main`/`MAIN`, `loc_br01`/`BR01`, `loc_wh01`/`WH01`, `loc_wh02`/`WH02`) ကို id ဖြင့် ရှာပြီး မရှိသေးသောဂိုဒေါင်ကိုသာ ထည့်ပါသည်။ / It looks up the four seed locations by id and inserts only missing ones.
- `/health` သည် process နှင့် in-memory ready အခြေအနေကို ပြပါသည်။ `/ready` သည် ဂိုဒေါင်စစ်ချက် ပြီးမှ `200` ပြန်ပေးပါသည်။ နှစ်ခုစလုံးသည် ဂျာနယ်ညှိပြီးကြောင်း မပြပါ။ / `/health` reports process and in-memory ready state. `/ready` returns `200` only after the location check. Neither indicates journals have been reconciled.
- Login rate limit သည် process မှတ်ဉာဏ်ထဲတွင် ရှိသည်။ ဂျာနယ်နံပါတ်ကို PostgreSQL advisory lock ဖြင့် ကာကွယ်ထားသည်။ / The login rate limit lives in process memory. Journal numbers are protected with a PostgreSQL advisory lock.

## ခွင့်ပြုချက်စနစ် · Permission model

- Role သုံးခုမှာ `ADMIN`, `ENTRY`, `READ_ONLY` တို့ဖြစ်ပါသည် (`web/src/auth/roles.ts`)။ / Three roles: `ADMIN`, `ENTRY`, `READ_ONLY`.
- Module ခွင့်ပြုချက်များမှာ `buyers`, `items`, `suppliers`, `customers`, `purchases`, `sales`, `inventory`, `stock`, `reports` တို့ဖြစ်ပြီး တန်ဖိုးများမှာ `none` / `view` / `edit` ဖြစ်ပါသည် (`web/src/auth/access.ts`)။ `READ_ONLY` အတွက် မူလက အားလုံး `view`၊ `ENTRY` အတွက် အားလုံး `edit` ဖြစ်ပါသည်။ / Module access is `none` / `view` / `edit` for `buyers`, `items`, `suppliers`, `customers`, `purchases`, `sales`, `inventory`, `stock`, `reports`. Defaults: `READ_ONLY` views everything, `ENTRY` edits everything.
- အရောင်းနှင့် အဝယ်အတွက် row scope (`all` / `own`) ကိုလည်း သတ်မှတ်နိုင်ပါသည်။ / Sales and purchases also support a row scope (`all` / `own`).
- Server ဘက်တွင် `requireAuth`, `requireAdmin`, `requireModule(...)` middleware များက ကာကွယ်ပါသည် (`server/src/middleware/auth.ts`)။ Web ဘက်တွင် `ModuleOnly`, `AdminOnly`, `AnyModule` route guard များ (`web/src/App.tsx`) က ကာကွယ်ပါသည်။ / On the server, `requireAuth`, `requireAdmin` and `requireModule(...)` guard the routes. On the web, the `ModuleOnly`, `AdminOnly` and `AnyModule` route guards protect pages.

## Production build မှတ်စုများ · Production build notes

- `npm run build --prefix server` က `prisma generate` ကို `tsc` မလုပ်မီ run ပါသည်။ `prisma.config.ts` က `DATABASE_URL` ကို ဖတ်သောကြောင့် build မလုပ်မီ သတ်မှတ်ပါ — generation အတွက်သာ dummy URL ဖြင့် လုံလောက်ပါသည် (database ချိတ်ဆက်မှု မဖွင့်ပါ)။ / `npm run build --prefix server` runs `prisma generate` before `tsc`. Set `DATABASE_URL` before building — a dummy URL is enough for generation alone (no database connection is opened).
- Vite build ၏ 500 kB chunk သတိပေးချက်သည် အမှားမဟုတ်ပါ — main JS chunk သည် အကြမ်းဖျင်း 1.348 MB minified / 389.66 kB gzip ရှိပါသည်။ / The Vite 500 kB chunk warning is not an error — the main JS chunk is about 1.348 MB minified / 389.66 kB gzip.
- Web application သည် route တစ်ခုချင်းစီအတွက် page component များကို သုံးပြီး API ကို relative `/api/...` path များဖြင့် ခေါ်ပါသည်။ / The web app calls the API with relative `/api/...` paths.

## လိုင်စင်နှင့် လိုက်နာရန် · License and compliance

မူရင်း code ကို AGPL-3.0-or-later လိုင်စင်ဖြင့် ဖြန့်ချိထားပါသည်။ ပြင်ဆင်ပြီး ပြန်ဖြန့်ဝေပါက (သို့မဟုတ် ကွန်ရက်မှတစ်ဆင့် အသုံးပြုခွင့်ပေးပါက) သက်ဆိုင်ရာ source code ကို လိုင်စင်အတိုင်း ပေးရပါမည်။ Dependency လိုင်စင်များကို [DEPENDENCY-LICENSES.csv](DEPENDENCY-LICENSES.csv) တွင် ကြည့်ပါ။

The original code is released under AGPL-3.0-or-later. If you distribute a modified version (or let users interact with it over a network), you must provide the corresponding source code under the license. See [DEPENDENCY-LICENSES.csv](DEPENDENCY-LICENSES.csv) for dependency licenses.

> **သတိပေးချက် · Notice:** ဤ project တစ်ခုလုံးကို AI assistant များဖြင့် “vibe coding” ပုံစံဖြင့် ရေးသားထားသောကြောင့် AI က ထုတ်ပေးသော code တွင် အမှားများ ပါဝင်နိုင်ပါသည်။ ပြောင်းလဲမှုတိုင်းကို ကိုယ်တိုင်ဖတ်ရှုစစ်ဆေးပြီး tests run ကာ disposable database ပေါ်တွင်သာ စမ်းသပ်ပါ။ အပြည့်အစုံကို [AI-assisted development သတိပေးချက်](AI-DISCLAIMER.md) တွင် ကြည့်ပါ။ / This entire project was written with AI assistants in a “vibe coding” style, so AI-generated code can contain errors. Read every change yourself, run the tests, and test only on a disposable database. See the full [AI-assisted development notice](AI-DISCLAIMER.md).
