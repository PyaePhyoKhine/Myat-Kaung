# တင်သွင်းခြင်း လမ်းညွှန် · Deployment guide

ဤလမ်းညွှန်သည် မြတ်ကောင်းကို ကိုယ်ပိုင် server (သို့မဟုတ် cloud host) ပေါ်တွင် တင်သွင်းနည်းကို ရှင်းပြပါသည်။ အမြန်စတင်ရန် [စတင်အသုံးပြုနည်း](GETTING-STARTED.my.md) ကိုဖတ်ပါ။ နေ့စဉ်အသုံးပြုပုံကို [အသုံးပြုသူ လမ်းညွှန်](USER-GUIDE.md) တွင် ကြည့်ပါ။

This guide explains how to deploy Myat-Kaung on your own server (or cloud host). For a quick start, read [Getting started](GETTING-STARTED.my.md). For day-to-day use, see the [User guide](USER-GUIDE.md).

## လိုအပ်ချက်များ · Requirements

- Node.js နှင့် npm (container မသုံးသော တင်သွင်းမှုအတွက်) / Node.js and npm (for non-container deployment)
- PostgreSQL 16 (container image များတွင် `postgresql-client` 16 ကို သုံးပါသည်) / PostgreSQL 16 (the container images use `postgresql-client` 16)
- Container အသုံးပြုပါက Podman သို့မဟုတ် Docker / Podman or Docker if you use containers

## နည်းလမ်း ၁ — Container (အကြံပြုပါသည်) · Option 1 — Containers (recommended)

Repository root မှ image သုံးခုကို တည်ဆောက်ပါ။ / Build the three images from the repository root:

```bash
podman build -f Containerfile --target api -t myat-kaung-api .
podman build -f Containerfile --target migrate -t myat-kaung-migrate .
podman build -f Containerfile --target web -t myat-kaung-web .
```

| Target | အလုပ် · Job |
| --- | --- |
| `api` | Port `4000` ပေါ်ရှိ Node production server (`USER node` အဖြစ် run ပြီး၊ backup/restore အတွက် `postgresql-client` ပါဝင်သည်)။ Volume များ: `/app/server/var/backups`, `/app/server/var/receipts`, `/app/server/var/receipts-staging`။ / Node production server on port `4000` (runs as `USER node`, includes `postgresql-client` for backup/restore). Volumes: `/app/server/var/backups`, `/app/server/var/receipts`, `/app/server/var/receipts-staging`. |
| `migrate` | တစ်ကြိမ်သာ run သော `npx prisma migrate deploy` (Prisma CLI ပါဝင်သည်)။ / One-shot `npx prisma migrate deploy` (Prisma CLI present). |
| `web` | `deploy/Caddyfile` ဖြင့် `web/dist` ကို ဝန်ဆောင်မှုပေးသော Caddy။ `/api/*` နှင့် `/ready` ကို `myat-kaung-api:4000` သို့ reverse-proxy လုပ်ပြီး လုံခြုံရေး header များ သတ်မှတ်ပေးပါသည်။ / Caddy serving `web/dist` with `deploy/Caddyfile`; reverse-proxies `/api/*` and `/ready` to `myat-kaung-api:4000` and sets security headers. |

အစဉ်လိုက် တင်သွင်းပါ။ / Deploy in this order:

1. PostgreSQL တွင် database အလွတ် ဖန်တီးပြီး `DATABASE_URL` ကို ပြင်ဆင်ပါ။ Fresh deployment အတွက် `myat_kaung_test` ကို မသုံးပါနှင့် — ထို database သည် စမ်းသပ်ရန်အတွက်သာ ဖြစ်ပါသည်။ / Create an empty PostgreSQL database and set `DATABASE_URL`. Never use `myat_kaung_test` for a fresh deployment — that database is for tests only.
2. `migrate` image ကို application database ပေါ်တွင် run ပါ။ / Run the `migrate` image against the application database.
3. `api` container ကို စတင်ပါ။ `TRUST_PROXY=1` ကို သတ်မှတ်ပါ (Caddy နောက်ကွယ်တွင်ရှိသောကြောင့်)။ `JWT_SECRET` အတွက် အနည်းဆုံး ၃၂ လုံးရှိ၊ ခန့်မှန်းရန်ခက်သော random တန်ဖိုးကို သုံးပါ။ / Start the `api` container. Set `TRUST_PROXY=1` (the API sits behind Caddy). Use a `JWT_SECRET` of at least 32 characters that is hard to guess.
4. `web` container ကို စတင်ပါ။ Caddy အတွက် persistent `/data` volume လိုအပ်ပါသည် — မဟုတ်ပါက container ကို ပြန်တည်ဆောက်သည့်အခါ TLS certificate များ ပျောက်ပါမည်။ / Start the `web` container. Caddy needs a persistent `/data` volume — otherwise TLS certificates are lost when the container is recreated.
5. Browser တွင် site ကို ဖွင့်ပါ။ အသုံးပြုသူ မရှိသေးပါက login စာမျက်နှာတွင် ပထမဆုံး Admin ကို မှတ်ပုံတင်ပါ။ / Open the site in a browser. If there are no users yet, register the first admin on the login page.

**လုံခြုံရေး သတိထားရန် · Security notes**

- API container ၏ port `4000` ကို အင်တာနက်ပေါ်တွင် တိုက်ရိုက် မထုတ်ပြန်ပါနှင့်။ Web/Caddy container ကသာ public HTTP/HTTPS ကို လက်ခံရပါမည်။ / Never publish the API container's port `4000` to the public internet. Only the web/Caddy container should accept public HTTP/HTTPS.
- PostgreSQL ကို private network တွင်သာ ထားပါ။ / Keep PostgreSQL on a private network only.
- တကယ့် secret များကို `server/.env` (သို့မဟုတ် container secret) ထဲတွင်သာ ထားပါ။ Commit မလုပ်ပါနှင့်။ / Keep real secrets only in `server/.env` (or container secrets). Never commit them.

## နည်းလမ်း ၂ — Container မသုံးဘဲ · Option 2 — Without containers

Repository root မှ / From the repository root:

```bash
npm ci --prefix server
npm ci --prefix web
```

`server/.env` ကို ပြင်ဆင်ပါ (`server/.env.example` ကို ကူးပါ) — အနည်းဆုံး `DATABASE_URL` နှင့် `JWT_SECRET` (အနည်းဆုံး ၃၂ လုံး) လိုအပ်ပါသည်။ Production တွင် `WEB_ORIGIN` ကို browser origin ဖြင့် သတ်မှတ်ပါ။

Set up `server/.env` (copy `server/.env.example`) — at least `DATABASE_URL` and `JWT_SECRET` (at least 32 characters) are required. In production, set `WEB_ORIGIN` to your browser origin.

```bash
npm run db:generate --prefix server
npm run db:migrate
npm run build --prefix server
npm start --prefix server
npm run build --prefix web
```

မှတ်ချက် / Notes:

- `npm run build --prefix server` က `prisma generate` ကို `tsc` မလုပ်မီ run ပါသည်။ `prisma.config.ts` က `DATABASE_URL` ကို ဖတ်သောကြောင့် build မလုပ်မီ သတ်မှတ်ထားပါ။ Generation အတွက်သာ dummy URL ဖြင့် လုံလောက်ပါသည် — database ချိတ်ဆက်မှု မဖွင့်ပါ။ / `npm run build --prefix server` runs `prisma generate` before `tsc`. `prisma.config.ts` reads `DATABASE_URL`, so set it before building. A dummy URL is enough for generation alone — no database connection is opened.
- `npm start --prefix server` သည် working directory ကို `server` အဖြစ် သတ်မှတ်ပြီး `node dist/index.js` ကို run ပါသည်။ ကိုယ်တိုင် run ပါက `server` ဖိုဒါထဲကပဲ run ပါ — receipt နှင့် backup လမ်းကြောင်းများသည် ထို package root အောက်တွင်သာ မူလရှိပါသည်။ / `npm start --prefix server` sets the working directory to `server` and runs `node dist/index.js`. If you run it yourself, run it from the `server` folder — receipt and backup paths default under that package root.
- Development အတွက် `scripts/start.sh` / `scripts\start.ps1` (`tsx watch` + Vite) ကို သုံးပါ — production စတင် command မဟုတ်ပါ။ / For development use `scripts/start.sh` / `scripts\start.ps1` (`tsx watch` + Vite) — it is not the production start command.
- Vite က `web/dist` ထဲသို့ ရေးပါသည်။ API က ထိုဖိုင်များကို ဝန်ဆောင်မှု မပေးပါ — production တွင် Caddy (သို့မဟုတ် အခြား static server + reverse proxy) လိုအပ်ပါသည်။ / Vite writes to `web/dist`. The API does not serve those files — production needs Caddy (or another static server + reverse proxy).

## ကျန်းမာရေး စစ်ဆေးမှု · Health checks

| Endpoint | အဓိပ္ပာယ် · Meaning |
| --- | --- |
| `GET /health` | Process ရှင်နေကြောင်း ပြပါသည် (internal check)။ Caddy က public အဖြစ် မထုတ်ပြန်ပါ။ / Process is up (internal check). Caddy does not expose it publicly. |
| `GET /ready` | Seed ဂိုဒေါင်စစ်ချက် ပြီးပါက `200` ပြန်ပေးပြီး Caddy က proxy လုပ်ပါသည်။ မပြီးသေးပါက `503` ပြန်ပေးပါသည်။ / Returns `200` after the seed-location check and is proxied by Caddy; otherwise `503`. |

နှစ်ခုစလုံးသည် ဂျာနယ်ကို ပြန်မတည်ဆောက်ပါ၊ FIFO ကိုလည်း ပြန်မကစားပါ။ / Neither request rebuilds journals or replays FIFO.

Server စဖွင့်ချိန်တွင် `ensureInventoryLocations()` သာ run ပြီး seed ဂိုဒေါင်လေးခုကို စစ်ကာ မရှိသေးသောဂိုဒေါင်ကိုသာ ထည့်ပါသည်။ စာရင်းဇယားနှင့် default ငွေသားအကောင့်ကို migration `20261128043100_seed_chart_if_missing` က ထည့်ပါသည် — server စဖွင့်ခြင်းက မဖန်တီးပါ။

On startup only `ensureInventoryLocations()` runs: it checks the four seed locations and inserts only missing ones. The chart of accounts and the default cash account come from migration `20261128043100_seed_chart_if_missing` — server startup does not create them.

## Backup နှင့် Restore · Backup and restore

အပြည့်အစုံကို root [README](../README.md) နှင့် [နေ့စဉ် လုပ်ငန်းစဉ် လမ်းညွှန်](DAILY-WORKFLOW.md) တို့တွင် ကြည့်ပါ။ အတိုချုပ်မှာ —

Full details are in the root [README](../README.md) and the [Daily workflow guide](DAILY-WORKFLOW.md). In short:

1. Admin API ဖြင့် backup ယူပါ (`POST /api/backup`) သို့မဟုတ် `pg_dump --format=custom` ကို ကိုယ်တိုင် run ပါ။ / Take a backup via the admin API (`POST /api/backup`) or run `pg_dump --format=custom` yourself.
2. `server/var/receipts` နှင့် `server/var/receipts-staging` ကို တူညီသောနေရာသို့ ကူးပါ — dump ထဲတွင် ပြေစာဖိုင်များ မပါဝင်ပါ။ / Copy `server/var/receipts` and `server/var/receipts-staging` to the same place — dumps do not contain receipt files.
3. Restore မလုပ်မီ disposable database တွင်သာ စမ်းပါ။ In-app restore (`POST /api/backup/restore`) သည် `pg_restore --clean --if-exists` ဖြင့် ရွေးထားသော database ကို အစားထိုးပြီး ပြေစာဖိုင်များကို ပြန် restore မလုပ်ပါ။ / Practise restore only on a disposable database first. In-app restore (`POST /api/backup/restore`) replaces the selected database with `pg_restore --clean --if-exists` and does not restore receipt files.

## Upgrade လုပ်ခြင်း · Upgrading

1. Code အသစ်ကို pull လုပ်ပြီး lockfile အတိအကျ install လုပ်ပါ (`npm ci --prefix server`, `npm ci --prefix web`)။ / Pull the new code and install exactly the lockfiles (`npm ci --prefix server`, `npm ci --prefix web`).
2. Migration အသစ်များ ရှိမရှိ စစ်ပါ — `npm run db:migrate:status`။ လိုအပ်ပါက backup ယူပြီးမှ `npm run db:migrate` ကို run ပါ။ Migration အစဉ်နှင့် အသေးစိတ်ကို [Migration လမ်းညွှန်](MIGRATION.my.md) တွင် ကြည့်ပါ။ / Check for new migrations with `npm run db:migrate:status`. If needed, back up first, then run `npm run db:migrate`. See the [Migration guide](MIGRATION.my.md) for order and details.
3. `db:push` ကို production မှာ မသုံးပါနှင့်။ / Never use `db:push` in production.
4. Server နှင့် web ကို ပြန်တည်ဆောက်/ပြန်စတင်ပါ။ `/ready` က `200` ပြန်ပေးကြောင်း စစ်ပါ။ / Rebuild/restart server and web. Confirm `/ready` returns `200`.

## ပြဿနာဖြေရှင်းခြင်း · Troubleshooting

| ပြဿနာ · Problem | စစ်ဆေးရန် · Check |
| --- | --- |
| Server မစတင်ပါ · Server does not start | `DATABASE_URL` နှင့် `JWT_SECRET` (အနည်းဆုံး ၃၂ လုံး၊ `change-me` မပါရ) ကို စစ်ပါ။ `GET /ready` ကို စမ်းကြည့်ပါ။ / Check `DATABASE_URL` and `JWT_SECRET` (at least 32 characters, no `change-me`). Try `GET /ready`. |
| Migration fail ဖြစ်ပါသည် · Migration fails | `npm run db:migrate:status` ဖြင့် အခြေအနေကို စစ်ပါ။ `check_constraints` မတင်မီ `docs/CHECK-PRECHECK.sql` ကို run ပါ။ Backup မှ ပြန်ထားနိုင်ရန် အဆင်သင့်ရှိထားပါ။ / Check status with `npm run db:migrate:status`. Run `docs/CHECK-PRECHECK.sql` before `check_constraints`. Keep a backup ready to restore from. |
| Browser မှ API မရပါ · Browser cannot reach the API | Production တွင် `WEB_ORIGIN` ကို စစ်ပါ။ `/api` ကို Caddy/reverse proxy က ပို့ပေးနေကြောင်း စစ်ပါ။ API port `4000` ကို တိုက်ရိုက် မထုတ်ပြန်ထားကြောင်း အတည်ပြုပါ။ / In production check `WEB_ORIGIN`. Confirm Caddy/the reverse proxy forwards `/api`. Make sure API port `4000` is not published directly. |
| Backup/restore tools မတွေ့ပါ · Backup tools not found | `pg_dump`/`pg_restore` ကို `PATH` ထဲမှာ ရှာပြီး၊ မတွေ့ပါက Windows တွင် `Program Files\PostgreSQL\<version>\bin` အောက်မှာ ရှာပါသည်။ / `pg_dump`/`pg_restore` are looked up on `PATH`, then under `Program Files\PostgreSQL\<version>\bin` on Windows. |
