# Myat-Kaung · မြတ်ကောင်း

မြတ်ကောင်းသည် အဝယ်၊ အရောင်း၊ လက်ကျန်နှင့် နှစ်ဖက်စာရင်းသွင်းခြင်းတို့အတွက် ဆိုင်စာရင်းကိုင် Web Application ဖြစ်ပါသည်။

Myat-Kaung is a shop accounting web application for purchases, sales, stock, and double-entry journals. The API is `server`. The web app is `web`. Production hosting uses the multi-stage `Containerfile` (api, migrate, web) and `deploy/Caddyfile` as a reverse proxy in front of the API.

[မြန်မာလို စတင်အသုံးပြုနည်း](docs/GETTING-STARTED.my.md) · [Getting started (Burmese)](docs/GETTING-STARTED.my.md) · [အသုံးပြုသူ လမ်းညွှန် / User guide](docs/USER-GUIDE.md) · [နေ့စဉ် လုပ်ငန်းစဉ် / Daily workflow](docs/DAILY-WORKFLOW.md) · [တင်သွင်းခြင်း / Deployment](docs/DEPLOYMENT.md) · [API Reference](docs/API-REFERENCE.md) · [Developer လမ်းညွှန် / Developer guide](docs/DEVELOPER-GUIDE.md) · [ပြဿနာဖြေရှင်းခြင်း / Troubleshooting](docs/TROUBLESHOOTING.md) · [စာရွက်စာတမ်းများ / Documentation](docs/README.md) · [လိုင်စင် / License](LICENSE) · [ပါဝင်ကူညီရန် / Contributing](CONTRIBUTING.md) · [ဖြန့်ချိရန် လမ်းညွှန် / Release guide](docs/RELEASE.my.md)

ဤ project ၏ မူရင်း code ကို GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later) ဖြင့် ဖြန့်ချိရန် သတ်မှတ်ထားပါသည်။ အသေးစိတ်ကို LICENSE တွင် ဖတ်ရှုပါ။ ပြင်ဆင်ထားသော version ကို ဖြန့်ဝေခြင်း သို့မဟုတ် ကွန်ရက်မှတစ်ဆင့် အသုံးပြုခွင့်ပေးခြင်းအတွက် လိုင်စင်ပါ သက်ဆိုင်ရာ စည်းကမ်းများကို လိုက်နာရပါမည်။

The original code of this project is released under the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later). See LICENSE for the full text. If you distribute a modified version, or let users interact with it over a network, you must follow the license terms — in particular, provide the corresponding source code under the same license.

## AI-assisted development notice · AI ဖြင့် ရေးသားထားကြောင်း သတိပေးချက်

ဤ project တစ်ခုလုံးကို AI assistant များ၏ အကူအညီဖြင့် “vibe coding” ပုံစံဖြင့် ရေးသားတီထွင်ထားခြင်း ဖြစ်ပါသည်။ AI က ထုတ်ပေးသော code နှင့် စာရွက်စာတမ်းများသည် အမှားပါဝင်နိုင်ပါသည်။ မသုံးမီ ကိုယ်တိုင်စမ်းသပ်စစ်ဆေးပြီး backup ယူထားပါ။ အပြည့်အစုံကို [AI-assisted development သတိပေးချက်](docs/AI-DISCLAIMER.md) တွင် ကြည့်ပါ။

This entire project was written with the help of AI assistants in a “vibe coding” style. Code and documentation produced by AI can contain errors. Test and review it yourself, and take a backup, before using it. See the full [AI-assisted development notice](docs/AI-DISCLAIMER.md).

## Required software · လိုအပ်သော software

- **Node.js 22 LTS (သို့မဟုတ် ^20.19 / >=24)** — `node` နှင့် `npm` ပါဝင်ပါသည်။ Download: <https://nodejs.org/en/download> (Windows ဆိုပါက Windows Installer `.msi` ကို ရွေးပါ။ ဥပမာ စမ်းသပ်အသုံးပြုထားသော version: `node-v22.23.5-x64.msi`)။
- **PostgreSQL 16** — `pg_dump` နှင့် `pg_restore` tools များ ပါဝင်ပါသည်။ Download: <https://www.postgresql.org/download/windows/> (Windows installer; ဥပမာ စမ်းသပ်အသုံးပြုထားသော version: `postgresql-16.16-2-windows-x64.exe`။ Installer ထဲတွင် server ကို `127.0.0.1:5432` မှာ run စေပါ။)
- Container အသုံးပြုပါက Node.js / PostgreSQL ကို host ပေါ်တွင် တပ်ဆင်ရန် မလိုပါ — api image ထဲတွင် `postgresql-client` မှတစ်ဆင့် ပါဝင်ပါသည်။

- **Node.js 22 LTS (or ^20.19 / >=24)** — includes `node` and `npm`. Download: <https://nodejs.org/en/download> (on Windows pick the Windows Installer `.msi`; tested version: `node-v22.23.5-x64.msi`).
- **PostgreSQL 16** — includes the `pg_dump` and `pg_restore` tools. Download: <https://www.postgresql.org/download/windows/> (Windows installer; tested version: `postgresql-16.16-2-windows-x64.exe`. Let the installer run the server on `127.0.0.1:5432`.)
- With containers you do not need Node.js / PostgreSQL on the host — the api image ships `postgresql-client`.

The backup code looks for those PostgreSQL tools on `PATH`, then under `Program Files\PostgreSQL\<version>\bin` on Windows.

Backup code သည် ထို PostgreSQL tools များကို Windows တွင် `PATH` ထဲက အရင်ရှာပြီး၊ မတွေ့ပါက `Program Files\PostgreSQL\<version>\bin` အောက်မှာ ရှာပါသည်။

## Directory layout · ဖိုင်တွဲအထားအသို

- `server` — Express API. Production start must use this directory as the working directory. / Express API ဖြစ်ပါသည်။ Production စတင်သည့်အခါ ဤဖိုင်တွဲကို working directory အဖြစ် သုံးရပါမည်။
- `web` — Vite React application. / Vite + React web application ဖြစ်ပါသည်။
- `Containerfile` — builds `api`, `migrate`, and `web` image targets. / `api`၊ `migrate` နှင့် `web` image target များကို တည်ဆောက်ပါသည်။
- `deploy/Caddyfile` — Caddy reverse proxy for HTTPS and `/api` routing. / HTTPS နှင့် `/api` လမ်းကြောင်းပို့ပေးရန် Caddy reverse proxy ဖြစ်ပါသည်။
- `server/prisma/schema.prisma` — Prisma schema.
- `server/prisma/migrations` — eighteen migration directories. / migration ဖိုင်တွဲ ၁၈ ခု ရှိပါသည်။
- `server/.env.example` — variable names only. Do not treat its placeholder text as a real secret. / variable အမည်များသာ ပါဝင်ပါသည်။ placeholder စာသားများကို တကယ့် secret အဖြစ် မယူဆပါနှင့်။
- `docs/MIGRATION.my.md` — migration order and startup behavior (Burmese). / migration အစဉ်နှင့် စတင်လည်ပတ်ပုံ (မြန်မာလို)။

## Install · တပ်ဆင်ခြင်း

### OS အလိုက် လိုအပ်ချက်များ · Requirements by OS

သုံးနိုင်သော စက်များ / Supported machines: Windows အခြားစက် · Ubuntu 24.04 LTS Server · Ubuntu 24.04 LTS GNOME Desktop · Fedora 45 Workstation · Fedora 45 Silverblue။

အနည်းဆုံး လိုအပ်ချက်များ / Minimum requirements:

- Node.js 22.12 သို့မဟုတ် အသစ် (20.19 လည်းရ) နှင့် npm 7 သို့မဟုတ် အသစ် — Ubuntu 24.04 ပါလာသော Node 18 သည် **မရပါ**။ / Node.js 22.12 or newer (20.19 also works) and npm 7 or newer — the Node 18 shipped with Ubuntu 24.04 does **not** work.
- PostgreSQL — `127.0.0.1` port `5432` မှာ ဖွင့်ထားရမည်။ Backup လုပ်မည်ဆိုပါက `pg_dump` နှင့် `pg_restore` သည် `PATH` မှာ ရှိရမည်။ / PostgreSQL listening on `127.0.0.1` port `5432`. For backups, `pg_dump` and `pg_restore` must be on `PATH`.

**Windows (အခြားစက်):** Node.js installer (<https://nodejs.org/en/download>) နှင့် PostgreSQL Windows installer (<https://www.postgresql.org/download/windows/>) ကို install လုပ်ပါ။ ပြီးရင် အောက်ပါ `npm run setup` ကို သုံးပါ။ / **Windows (another machine):** install the Node.js installer (<https://nodejs.org/en/download>) and the PostgreSQL Windows installer (<https://www.postgresql.org/download/windows/>), then use `npm run setup` below.

**Ubuntu 24.04 (Desktop သို့မဟုတ် Server):**

```bash
sudo apt update
sudo apt install -y postgresql postgresql-contrib postgresql-client curl ca-certificates gnupg unzip
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo systemctl enable --now postgresql
sudo -u postgres psql -c "ALTER USER postgres PASSWORD 'choose-a-password';"
```

**Fedora 45 Workstation:**

```bash
sudo dnf install -y nodejs npm postgresql-server postgresql unzip
sudo postgresql-setup --initdb
sudo systemctl enable --now postgresql
sudo -u postgres psql -c "ALTER USER postgres PASSWORD 'choose-a-password';"
```

Fedora တွင် `127.0.0.1` က `ident` ဖြစ်နေပါက `pg_hba.conf` ကို `scram-sha-256` သို့ ပြင်ပြီး PostgreSQL ကို reload လုပ်ပါ။ / On Fedora, if `127.0.0.1` uses `ident`, change `pg_hba.conf` to `scram-sha-256` and reload PostgreSQL.

**Fedora 45 Silverblue:** Host ပေါ်တွင် Podman ဖြင့် PostgreSQL ကို ဖွင့်ပါ၊ ပြီးရင် `toolbox enter` လုပ်ပြီး Node 22 ကို တပ်ဆင်ပါ။ သို့မဟုတ် `./scripts/install-linux.sh` က ထိုအဆင့်များကို အလိုအလျောက် လုပ်ပေးပါသည် (Silverblue host တွင် PostgreSQL container `myat-kaung-pg` ကို ဖွင့်ပြီး toolbox ထဲ ဝင်ခိုင်းပါသည်)။ / **Fedora 45 Silverblue:** run PostgreSQL on the host with Podman, then `toolbox enter` and install Node 22 inside the toolbox. Or let `./scripts/install-linux.sh` do it automatically (on the Silverblue host it starts the PostgreSQL container `myat-kaung-pg` and asks you to enter the toolbox).

Source ကို ရယူခြင်း / Getting the source:

```bash
git clone https://github.com/PyaePhyoKhine/Myat-Kaung.git
cd Myat-Kaung
```

Zip ဖြင့် ရယူပါက ဖြည်ပြီး ထိုဖိုင်တွဲထဲသို့ ဝင်ပါ။ Linux တွင်ဆိုပါက `chmod +x scripts/*.sh` ကို run ပါ။ ဖိုင်တွဲထဲတွင် `package.json`၊ `server`၊ `web`၊ `scripts` ရှိရမည်။ `server/.env` မရှိရသေးပါ — ဒါ ပုံမှန်ပါ။ Source ထဲတွင် ဆိုင်အချက်အလက်၊ dump၊ ပြေစာပုံ၊ စကားဝှက် (`server/.env`) နှင့် `node_modules` မပါဝင်ပါ။ ဆိုင်အသစ်တွင် ဗလာ database အသစ်ဖြင့် စတင်ပါသည်။ / Or download the ZIP, extract it, then enter that folder. On Linux run `chmod +x scripts/*.sh`. It must contain `package.json`, `server`, `web` and `scripts`. `server/.env` does not exist yet — that is normal. The source contains no shop data, dumps, receipt images, passwords (`server/.env`) or `node_modules`. You start on a new machine with an empty database.

### အလွယ်ဆုံး နည်းလမ်း — Root မှ `npm run setup` · Easiest way — `npm run setup` from the root

Repository root တွင် အောက်ပါ command ကို run ပါ:

```bash
npm run setup
```

ဤ command သည် `scripts/setup.mjs` ကို run ပါသည်။ လုပ်ဆောင်ချက်များမှာ —

1. Node/npm version ကို စစ်ဆေးပါသည် (Prisma 7.10.1 အတွက် Node ^20.19၊ ^22.12 သို့မဟုတ် >=24 လိုအပ်ပါသည်)။
2. PostgreSQL သည် `127.0.0.1:5432` မှာ နားထောင်နေကြောင်း စစ်ဆေးပါသည်။
3. `server` နှင့် `web` တို့အတွက် `npm ci` ဖြင့် dependencies များကို install လုပ်ပါသည်။
4. `server/.env` မရှိသေးပါက PostgreSQL user/password ကို မေးပြီး အသစ်ဖန်တီးပါသည် (`JWT_SECRET` ကို အလိုအလျောက် ထုတ်ပေးပါသည်)။ ရှိပြီးသား `server/.env` ကို မပြင်ပါ။
5. `myat_kaung` database မရှိသေးပါက ဖန်တီးပါသည် (ရှိပြီးသား database ကို မဖျက်ပါ၊ `myat_kaung_test` ကိုတော့ မဖန်တီးပါ)။
6. Prisma Client ကို generate လုပ်ပြီး `prisma migrate deploy` ကို run ပါသည်။
7. API (`http://127.0.0.1:4000`) နှင့် Web (`http://localhost:5173`) ကို စတင်ပြီး browser ကို ဖွင့်ပေးပါသည်။ ရပ်ရန် `Ctrl+C` ကို နှိပ်ပါ။

Run this command from the repository root:

```bash
npm run setup
```

It runs `scripts/setup.mjs`, which: checks the Node/npm version (Prisma 7.10.1 needs Node ^20.19, ^22.12 or >=24); checks that PostgreSQL listens on `127.0.0.1:5432`; installs dependencies with `npm ci` in `server` and `web`; creates `server/.env` if it is missing (asking for the PostgreSQL user/password and generating `JWT_SECRET` — an existing `server/.env` is never modified); creates the `myat_kaung` database if it does not exist (never deletes an existing database, and never creates `myat_kaung_test`); generates the Prisma Client and runs `prisma migrate deploy`; then starts the API (`http://127.0.0.1:4000`) and the Web app (`http://localhost:5173`) and opens your browser. Press `Ctrl+C` to stop both.

> **မှတ်ချက် · Note:** `npm run setup` ကို repository root (`package.json` ရှိသောနေရာ) မှသာ run ရပါမည်။ `server` သို့မဟုတ် `web` ဖိုင်တွဲထဲက run လျှင် မတွေ့ရပါ။ PostgreSQL ကို အရင် install လုပ်ထားပြီး service run နေမှ setup က အလုပ်လုပ်ပါသည်။
>
> Run `npm run setup` only from the repository root (where `package.json` is). It will not be found inside `server` or `web`. PostgreSQL must already be installed and running for setup to work.

### Linux တွင် script ဖြင့် · On Linux with the script

Ubuntu/Fedora တွင် Node.js နှင့် PostgreSQL တပ်ဆင်ခြင်းကိုပါ script က လုပ်ပေးနိုင်ပါသည်:

```bash
chmod +x scripts/*.sh
./scripts/install-linux.sh
```

`scripts/install-linux.sh` သည် OS ကို သိပြီး Ubuntu တွင် Node 22 (NodeSource) နှင့် PostgreSQL ကို၊ Fedora တွင် `nodejs`/`npm` နှင့် PostgreSQL server ကို တပ်ဆင်ကာ စကားဝှက်နှင့် `pg_hba.conf` (`ident` → `scram-sha-256`) ကို ပြင်ပြီး နောက်ဆုံး `npm run setup` ကို ဆက်ခေါ်ပါသည်။ Silverblue host တွင်ဆိုပါက Podman PostgreSQL container ကို ဖွင့်ပြီး `toolbox enter` ဖြင့် အတွင်းထဲက ဆက်လုပ်ခိုင်းပါသည်။ Root အဖြစ် run မရပါ — သာမန် user အဖြစ် run ပါ။

On Ubuntu/Fedora the script can also install Node.js and PostgreSQL for you:

```bash
chmod +x scripts/*.sh
./scripts/install-linux.sh
```

`scripts/install-linux.sh` detects the OS, installs Node 22 (NodeSource) and PostgreSQL on Ubuntu, or `nodejs`/`npm` and the PostgreSQL server on Fedora, sets the password and fixes `pg_hba.conf` (`ident` → `scram-sha-256`), then calls `npm run setup`. On a Silverblue host it starts the Podman PostgreSQL container and tells you to continue inside `toolbox enter`. Do not run it as root — use a normal user.

### နောက်တစ်ခါ ပြန်ဖွင့်ရန် · Starting again later

PostgreSQL service ကို ဖွင့်ထားပါ။ ပြီးရင် —

```bash
# Linux
./scripts/start.sh

# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

`scripts/start.sh` နှင့် `scripts/start.ps1` တို့သည် ပထမဆုံး setup မပြီးသေးပါက `npm run setup` ကို အလိုအလျောက် ခေါ်ပြီး၊ ပြီးပါက API နှင့် Web ကို စတင်ပေးပါသည်။ ရပ်ရန် `Ctrl+C` ကို နှိပ်ပါ။ script မသုံးဘဲ terminal နှစ်ခုတွင် `npm run dev:api` နှင့် `npm run dev:web` ကိုလည်း သီးခြား run နိုင်ပါသည်။ Ubuntu Server တွင် browser မရှိပါက အခြားစက်မှ `http://<server-ip>:5173` ကို ဖွင့်ပါ။

Keep the PostgreSQL service running, then —

```bash
# Linux
./scripts/start.sh

# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

`scripts/start.sh` and `scripts/start.ps1` call `npm run setup` automatically if the first setup is not done yet, otherwise they start the API and Web. Press `Ctrl+C` to stop. Without the scripts, run `npm run dev:api` and `npm run dev:web` in two terminals. On Ubuntu Server without a browser, open `http://<server-ip>:5173` from another machine.

### မလုပ်ရမည့် အရာများ · Do not do these

- ဒီဆိုင်က database ကို ဆိုင်အသစ်ဆီ မကူးပါနှင့်။ Data မတူပါ။ / Do not copy this shop's database to a new shop. The data is different.
- `server/.env` ကို တစ်ခြားစက်ကနေ ကူးမသုံးပါနှင့်။ / Do not copy `server/.env` from another machine.
- Windows `node_modules` ကို Linux ဆီ မကူးပါနှင့်။ / Do not copy Windows `node_modules` to Linux.
- `prisma db push` မသုံးပါနှင့်။ / Never use `prisma db push`.
- Production တွင် `NODE_ENV=production` ထားပြီး setup မလုပ်ပါနှင့်။ / Do not run setup with `NODE_ENV=production`.

### လက်စစ် နည်းလမ်း · Manual way

From the repository root, the project install script is: / Repository root မှ project install script ကို run နိုင်ပါသည်:

```bash
npm run install:all
```

That runs `npm install` in `server` and `web`. Each directory has its own `package-lock.json`. To install exactly those lockfiles without changing them:

`server` နှင့် `web` တို့တွင် `npm install` ကို run ပါသည်။ ဖိုင်တွဲတစ်ခုစီတွင် သူ့ `package-lock.json` ရှိပါသည်။ lockfile များကို မပြောင်းလဲဘဲ အတိအကျ install လုပ်လိုပါက:

```bash
npm ci --prefix server
npm ci --prefix web
```

## Environment variables · ပတ်ဝန်းကျင် variable များ

Put these in `server/.env`. Do not commit real values. / ဤတန်ဖိုးများကို `server/.env` ထဲတွင်ထားပါ။ တကယ့်တန်ဖိုးများကို commit မလုပ်ပါနှင့်။

| Variable | Required | Purpose / ရည်ရွယ်ချက် |
| --- | --- | --- |
| `DATABASE_URL` | Yes / လိုအပ်သည် | PostgreSQL URL for the application database. Prisma reads it from `server/prisma.config.ts`. / Application database အတွက် PostgreSQL URL ဖြစ်ပါသည်။ Prisma က `server/prisma.config.ts` မှတစ်ဆင့် ဖတ်ပါသည်။ |
| `JWT_SECRET` | Yes / လိုအပ်သည် | Signs login tokens. Registration and login fail without it. / Login token လက်မှတ်ထိုးရန် သုံးပါသည်။ မရှိပါက မှတ်ပုံတင်ခြင်းနှင့် login မရပါ။ |
| `PORT` | No / မလိုအပ်ပါ | API port. Defaults to `4000`. Do not publish this port on the public internet; put Caddy (or another reverse proxy) in front. / API port ဖြစ်ပါသည်။ မူလက `4000` ဖြစ်ပါသည်။ ဤ port ကို အင်တာနက်ပေါ်တွင် တိုက်ရိုက် မထုတ်ပြန်ပါနှင့်၊ Caddy (သို့မဟုတ် အခြား reverse proxy) ကို ရှေ့တွင်ထားပါ။ |
| `WEB_ORIGIN` | No / မလိုအပ်ပါ | Comma-separated browser origins allowed by CORS. When unset, the API reflects the request origin. / CORS အတွက် ခွင့်ပြုထားသော browser origin များကို comma ဖြင့် ခွဲရေးနိုင်ပါသည်။ မသတ်မှတ်ထားပါက API က လာရောက်သော origin ကိုပဲ ပြန်အသုံးပြုပါသည်။ |
| `TEST_DATABASE_URL` | Tests only / စမ်းသပ်ရန်အတွက်သာ | Used by `npm test`. It must name `myat_kaung_test` on local port `5432`. It is not used to start the API. / `npm test` က သုံးပါသည်။ local port `5432` ရှိ `myat_kaung_test` ကို ညွှန်းရပါမည်။ API စတင်ရာတွင် မသုံးပါ။ |
| `TRUST_PROXY` | No / မလိုအပ်ပါ | Express `trust proxy` hop count. Set to `1` when Caddy (or another reverse proxy) is in front. / Express `trust proxy` hop အရေအတွက် ဖြစ်ပါသည်။ Caddy (သို့မဟုတ် အခြား reverse proxy) ရှေ့တွင်ရှိပါက `1` ဟု သတ်မှတ်ပါ။ |
| `BACKUP_DIR` | No / မလိုအပ်ပါ | Absolute directory for `pg_dump` files. Defaults to `server/var/backups` (server package root), not `process.cwd()`. / `pg_dump` ဖိုင်များအတွက် absolute path ဖြစ်ပါသည်။ မူလက `server/var/backups` (server package root အောက်) ဖြစ်ပြီး `process.cwd()` မဟုတ်ပါ။ |
| `BACKUP_KEEP` | No / မလိုအပ်ပါ | How many `backup_*` dumps (and separately how many `prerestore_*` dumps) to keep. Defaults to `14`. / သိမ်းထားမည့် `backup_*` dump အရေအတွက် (နှင့် သီးခြား `prerestore_*` dump အရေအတွက်) ဖြစ်ပါသည်။ မူလက `14` ဖြစ်ပါသည်။ |

Example shape, with no real password: / တကယ့် password မပါသော နမူနာပုံစံ:

```text
DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/myat_kaung?schema=public"
TEST_DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/myat_kaung_test?schema=public"
JWT_SECRET="replace-with-a-long-random-string-32chars-min"
PORT=4000
WEB_ORIGIN="http://localhost:5173"
TRUST_PROXY=1
```

### Web dev server host names · Web dev server အမည်များ

The Vite server accepts `localhost`, IP addresses and this computer’s name. For any other name (a Tailscale or local domain), put `VITE_ALLOWED_HOSTS=name1,name2` in `web/.env.local` and restart.

Vite server က `localhost`၊ IP လိပ်စာနှင့် ဤကွန်ပျူတာအမည်ကို လက်ခံပါသည်။ အခြားအမည် (Tailscale သို့မဟုတ် local domain) ဖြင့် ဝင်လိုပါက `web/.env.local` ထဲတွင် `VITE_ALLOWED_HOSTS=name1,name2` ထည့်ပြီး ပြန်ဖွင့်ပါ။

## Securing a shop computer · ဆိုင်ကွန်ပျူတာ လုံခြုံရေး

The installers normally leave the app on the `postgres` superuser. Do these by hand after installing. / Installer သုံးပြီးပါက app သည် များသောအားဖြင့် `postgres` superuser ဖြင့် ချိတ်ဆက်နေပါမည်။ တပ်ဆင်ပြီးနောက် အောက်ပါတို့ကို ကိုယ်တိုင်လုပ်ပါ။

- Give the app its own PostgreSQL role without superuser rights, make it the owner of the `myat_kaung` database and its objects, and put it in `DATABASE_URL`. / App အတွက် superuser မဟုတ်သော PostgreSQL user သီးခြားဖန်တီးပါ။ `myat_kaung` database နှင့် ၎င်း၏ object များ၏ owner ဖြစ်စေပြီး `DATABASE_URL` တွင် ထည့်ပါ။
- On Windows, limit `server/.env` and `server/var` to your account, Administrators and SYSTEM (`icacls`). / Windows တွင် `server/.env` နှင့် `server/var` ကို သင့်အကောင့်၊ Administrators နှင့် SYSTEM သာ ဖတ်နိုင်အောင် `icacls` ဖြင့် သတ်မှတ်ပါ။
- Login attempts are written to `server/var/logs/auth.log` (no passwords or tokens). / Login ဝင်ရန် ကြိုးစားမှုများကို `server/var/logs/auth.log` တွင် မှတ်ပါသည် (password နှင့် token မပါပါ)။

## Database prerequisites · Database လိုအပ်ချက်များ

Create an empty PostgreSQL database before deploying migrations. This repository does not create that database. Point `DATABASE_URL` at it. Do not point a fresh deployment at `myat_kaung_test`. That database is reserved for tests.

Migration မတင်မီ PostgreSQL database အလွတ်တစ်ခု ဖန်တီးပါ။ ဤ repository က database ကို မဖန်တီးပါ။ `DATABASE_URL` ကို ထို database ကိုပဲ ညွှန်းပါ။ အသစ် deployment အတွက် `myat_kaung_test` ကို မသုံးပါနှင့်။ ထို database သည် စမ်းသပ်ရန်အတွက်သာ သတ်မှတ်ထားပါသည်။

## Tests · စမ်းသပ်ခြင်းများ

1. Create an empty PostgreSQL database named `myat_kaung_test` on local port `5432`. / Local port `5432` တွင် `myat_kaung_test` အမည်ရှိ PostgreSQL database အလွတ်တစ်ခု ဖန်တီးပါ။
2. Set `TEST_DATABASE_URL` (and a non-test `DATABASE_URL`) in `server/.env` or the shell. The host must be `localhost` or `127.0.0.1`, and the database name must be exactly `myat_kaung_test`. / `server/.env` သို့မဟုတ် shell ထဲတွင် `TEST_DATABASE_URL` (နှင့် စမ်းသပ်မဟုတ်သော `DATABASE_URL`) ကို သတ်မှတ်ပါ။ host သည် `localhost` သို့မဟုတ် `127.0.0.1` ဖြစ်ရမည်ဖြစ်ပြီး database အမည်မှာ `myat_kaung_test` အတိအကျ ဖြစ်ရပါမည်။
3. From `server`, run `npm test`. The `pretest` script runs `prisma migrate deploy` against `TEST_DATABASE_URL` only. The suite then runs every `src/**/*.test.ts` file with concurrency `1`. / `server` ဖိုင်တွဲမှ `npm test` ကို run ပါ။ `pretest` script က `TEST_DATABASE_URL` ပေါ်မှာသာ `prisma migrate deploy` လုပ်ပါသည်။ ထို့နောက် `src/**/*.test.ts` ဖိုင်အားလုံးကို concurrency `1` ဖြင့် run ပါသည်။

```bash
cd server
export TEST_DATABASE_URL="postgresql://USER:PASSWORD@127.0.0.1:5432/myat_kaung_test?schema=public"
export JWT_SECRET="replace-with-a-long-random-string-32chars-min"
npm test
```

Web unit tests: `cd web && npm test` (Vitest). / Web unit test များ: `cd web && npm test` (Vitest)။

## Prisma Client

From `server`: / `server` မှ:

```bash
npx prisma generate
```

The root-level equivalent is `npm run db:generate --prefix server`. / Root level အနေဖြင့် `npm run db:generate --prefix server` ကို သုံးနိုင်ပါသည်။

## Migrations · Migration များ

Deploy from `server`: / `server` မှ တင်ပါ:

```bash
npx prisma migrate deploy
```

From the repository root, `npm run db:migrate` runs that same command. Check status with `npx prisma migrate status` inside `server`, or `npm run db:migrate:status` from the root.

Repository root မှ `npm run db:migrate` က ထို command ကိုပဲ run ပါသည်။ အခြေအနေကို `server` ထဲမှာ `npx prisma migrate status` သို့မဟုတ် root မှ `npm run db:migrate:status` ဖြင့် စစ်နိုင်ပါသည်။

Container deployments can run the `migrate` image target (same `Containerfile`, stage `migrate`). Its command is `npx prisma migrate deploy`. It keeps the Prisma CLI (dependencies are not pruned). Run it against the application database before starting or replacing the `api` container.

Container deployment များတွင် `migrate` image target (တူညီသော `Containerfile`၊ stage `migrate`) ကို run နိုင်ပါသည်။ ၎င်း၏ command မှာ `npx prisma migrate deploy` ဖြစ်ပါသည်။ Prisma CLI ကို ထိန်းသိမ်းထားပါသည် (dependencies များကို မလျှော့ထားပါ)။ `api` container ကို စတင်ခြင်း သို့မဟုတ် အစားထိုးခြင်းမပြုမီ application database ပေါ်တွင် run ပါ။

`prisma migrate deploy` applies these directories in order: / `prisma migrate deploy` က အောက်ပါ ဖိုင်တွဲများကို အစဉ်အတိုင်း တင်ပါသည်:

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
14. `20261223020000_loan_seq_return_price`
15. `20261223030000_payment_money_account_required`
16. `20261223040000_applied_return_fk`
17. `20261224000000_integrity_rules`
18. `20261225000000_idempotency_keys`

Do not use `prisma db push` for deployment. Details of each migration are in `docs/MIGRATION.my.md`. Before deploying `check_constraints`, run the read-only queries in `docs/CHECK-PRECHECK.sql` on the target database.

Deployment အတွက် `prisma db push` ကို မသုံးပါနှင့်။ migration တစ်ခုချင်းစီ၏ အသေးစိတ်ကို `docs/MIGRATION.my.md` တွင် ကြည့်ပါ။ `check_constraints` ကို မတင်မီ target database ပေါ်တွင် `docs/CHECK-PRECHECK.sql` ထဲက read-only query များကို run ပါ။

The sixth migration inserts missing chart accounts, the four seed locations, and the default cash account. Startup does not rebuild journals and does not replay FIFO. Startup only checks those four location ids and inserts a location when its id is missing.

ဆဌမ migration က ပျောက်နေသော စာရင်းကုဒ်များ၊ seed ဂိုဒေါင်လေးခုနှင့် default ငွေသားအကောင့်ကို ထည့်ပါသည်။ Server စဖွင့်ခြင်းက ဂျာနယ်ကို ပြန်မတည်ဆောက်ပါ၊ FIFO ကိုလည်း ပြန်မကစားပါ။ စဖွင့်ချိန်တွင် ထိုဂိုဒေါင် id လေးခုကိုသာ စစ်ပြီး id မရှိသေးသောဂိုဒေါင်ကိုသာ ထည့်ပါသည်။

Migration 17 makes the database reject unbalanced journal entries, a unit that belongs to another item, and a loan whose party does not match its type. Migration 18 keeps resent-request keys across restarts.

Migration ၁၇ က debit/credit မညီသော ဂျာနယ်၊ တခြားပစ္စည်း၏ unit နှင့် အမျိုးအစားမကိုက်သော ချေးစာရင်းတို့ကို database က ပယ်ချစေပါသည်။ Migration ၁၈ က ထပ်ပို့ request များ၏ key ကို server ပြန်စပြီးနောက်ပါ မှတ်ထားပါသည်။

## Upgrading · ဗားရှင်းမြှင့်ခြင်း

Stop the app, take a backup, then run from the repository root: / App ကို ရပ်ပြီး backup ယူပါ။ ထို့နောက် repository root မှ run ပါ:

```
git pull
npm ci --prefix server
npm ci --prefix web
npm run db:migrate
npm run build
```

## First administrator · ပထမဆုံး စီမံခန့်ခွဲသူ (Admin)

Start the API, then open the web login page. `GET /api/auth/setup` returns `{ "needsSetup": true }` when the database has no users. The login page then shows registration.

API ကို စတင်ပြီး web login စာမျက်နှာကို ဖွင့်ပါ။ Database တွင် အသုံးပြုသူ မရှိပါက `GET /api/auth/setup` က `{ "needsSetup": true }` ကို ပြန်ပေးပါသည်။ ထိုအခါ login စာမျက်နှာတွင် မှတ်ပုံတင်ခြင်းကို ပြပါသည်။

`POST /api/auth/register` accepts JSON `{ "email", "password", "name" }`. `name` is optional. This creates the first user with role `ADMIN` only while the user table is empty. The password must be 8 to 200 characters and must not be the same as the email. If a user already exists, the endpoint refuses public registration.

`POST /api/auth/register` က JSON `{ "email", "password", "name" }` ကို လက်ခံပါသည်။ `name` သည် မလိုအပ်ပါ။ အသုံးပြုသူဇယား ဗလာဖြစ်နေစဉ်အတွင်းမှာသာ ပထမဆုံးအသုံးပြုသူကို role `ADMIN` ဖြင့် ဖန်တီးပေးပါသည်။ Password သည် ၈ လုံးမှ ၂၀၀ လုံးအထိရှိရမည်ဖြစ်ပြီး email နှင့် တူညီလို့ မရပါ။ အသုံးပြုသူ ရှိပြီးသား ဖြစ်ပါက ဤ endpoint က အများသုံး မှတ်ပုံတင်ခြင်းကို ပယ်ချပါသည်။

## Containers · Container များ

Build the three targets from the repository root: / Repository root မှ target သုံးခုကို တည်ဆောက်ပါ:

```bash
podman build -f Containerfile --target api -t myat-kaung-api .
podman build -f Containerfile --target migrate -t myat-kaung-migrate .
podman build -f Containerfile --target web -t myat-kaung-web .
```

- `api` — Node production server on port `4000`, runs as `USER node`, includes `postgresql-client` (`ARG PG_MAJOR`, default `16`) for backup/restore. Volumes: `/app/server/var/backups`, `/app/server/var/receipts`, `/app/server/var/receipts-staging`. / Port `4000` ပေါ်တွင် run သော Node production server ဖြစ်ပါသည်။ `USER node` အဖြစ် run ပြီး backup/restore အတွက် `postgresql-client` (`ARG PG_MAJOR`, မူလက `16`) ပါဝင်ပါသည်။ Volume များ: `/app/server/var/backups`၊ `/app/server/var/receipts`၊ `/app/server/var/receipts-staging`။
- `migrate` — one-shot `npx prisma migrate deploy` (Prisma CLI present; not pruned). / တစ်ကြိမ်သာ run သော `npx prisma migrate deploy` ဖြစ်ပါသည် (Prisma CLI ပါဝင်ပြီး မလျှော့ထားပါ)။
- `web` — Caddy serving `web/dist` with `deploy/Caddyfile`. / `deploy/Caddyfile` ဖြင့် `web/dist` ကို ဝန်ဆောင်မှုပေးသော Caddy ဖြစ်ပါသည်။

Do not publish the API container's port `4000` to the public internet. Only the web/Caddy container should accept public HTTP/HTTPS; it reverse-proxies `/api` (and `/ready`) to the API on the private network. Set `TRUST_PROXY=1` on the API when it sits behind Caddy.

API container ၏ port `4000` ကို အင်တာနက်ပေါ်တွင် တိုက်ရိုက် မထုတ်ပြန်ပါနှင့်။ Web/Caddy container ကသာ public HTTP/HTTPS ကို လက်ခံရပါမည်။ ၎င်းက private network ပေါ်ရှိ API သို့ `/api` (နှင့် `/ready`) ကို reverse-proxy လုပ်ပါသည်။ API သည် Caddy နောက်ကွယ်တွင်ရှိပါက `TRUST_PROXY=1` ကို သတ်မှတ်ပါ။

Caddy needs a persistent `/data` volume so TLS certificates survive container recreation.

TLS certificate များ container ကို ပြန်တည်ဆောက်သည့်အခါတွင်ပါ ကျန်ရှိနေစေရန် Caddy အတွက် persistent `/data` volume လိုအပ်ပါသည်။

## Production API (without containers) · Production API (container မသုံးဘဲ)

From the repository root: / Repository root မှ:

```bash
npm run build --prefix server
npm start --prefix server
```

`npm run build --prefix server` runs `prisma generate` before `tsc`, because a fresh `npm ci` does not generate the Prisma Client (`@prisma/client` has no `Prisma` export until generation runs). `prisma.config.ts` reads `DATABASE_URL` via `env()`, so set `DATABASE_URL` (in `server/.env` or the shell) before building. A dummy URL such as `postgresql://build:build@127.0.0.1:5432/build` is sufficient for generation alone; no database connection is opened. The `Containerfile` api-build stage does the same (`db:generate` with a dummy `DATABASE_URL`, then `build`).

`npm run build --prefix server` သည် `tsc` မလုပ်မီ `prisma generate` ကို run ပါသည်။ အကြောင်းမှာ အသစ် `npm ci` လုပ်ရုံနှင့် Prisma Client ကို generate မလုပ်သေးသောကြောင့် ဖြစ်ပါသည် (`@prisma/client` တွင် generation မလုပ်မချင်း `Prisma` export မရှိပါ)။ `prisma.config.ts` က `env()` မှတစ်ဆင့် `DATABASE_URL` ကို ဖတ်သောကြောင့် build မလုပ်မီ `DATABASE_URL` ကို သတ်မှတ်ပါ (`server/.env` သို့မဟုတ် shell ထဲတွင်)။ Generation အတွက်သာ `postgresql://build:build@127.0.0.1:5432/build` ကဲ့သို့သော dummy URL ဖြင့် လုံလောက်ပါသည်။ Database ချိတ်ဆက်မှုကို မဖွင့်ပါ။ `Containerfile` ၏ api-build stage ကလည်း ထိုနည်းအတိုင်းပဲ လုပ်ပါသည် (dummy `DATABASE_URL` ဖြင့် `db:generate`၊ ပြီးမှ `build`)။

`npm start --prefix server` runs `node dist/index.js` with the working directory set to `server`. If you start `node dist/index.js` yourself, run it from `server`. Receipt and backup paths default under that package root (`server/var/...`) unless `BACKUP_DIR` is set.

`npm start --prefix server` သည် working directory ကို `server` အဖြစ် သတ်မှတ်ပြီး `node dist/index.js` ကို run ပါသည်။ `node dist/index.js` ကို ကိုယ်တိုင် စတင်ပါက `server` ထဲကပဲ run ပါ။ `BACKUP_DIR` ကို မသတ်မှတ်ထားပါက receipt နှင့် backup လမ်းကြောင်းများသည် ထို package root အောက် (`server/var/...`) တွင်သာ မူလအဖြစ် ရှိပါသည်။

Development uses `npm run dev:api`, which is `tsx watch`. That is not the production start command.

Development အတွက် `npm run dev:api` (`tsx watch`) ကို သုံးပါသည်။ ၎င်းသည် production စတင် command မဟုတ်ပါ။

`GET /health` reports that the process is up (internal checks). Caddy does not expose `/health` publicly. `GET /ready` returns 200 after the seed-location check and is proxied by Caddy. Neither request replays accounting history.

`GET /health` က process ရှင်နေကြောင်းကို ပြပါသည် (internal check များဖြစ်ပါသည်)။ Caddy က `/health` ကို public အဖြစ် မထုတ်ပြန်ပါ။ `GET /ready` သည် seed location စစ်ဆေးမှု ပြီးနောက် 200 ကို ပြန်ပေးပြီး Caddy က proxy လုပ်ပါသည်။ နှစ်ခုစလုံးသည် စာရင်းသမိုင်းကို ပြန်မကစားပါ။

## Production web · Production web

Build the web app from the repository root: / Repository root မှ web app ကို တည်ဆောက်ပါ:

```bash
npm run build --prefix web
```

Vite writes the files to `web/dist`. The API does not serve those files. The browser calls relative `/api/...` paths.

Vite က ဖိုင်များကို `web/dist` ထဲသို့ ရေးပါသည်။ API က ထိုဖိုင်များကို ဝန်ဆောင်မှု မပေးပါ။ Browser က relative `/api/...` path များကို ခေါ်ပါသည်။

In development, `npm run dev:web` proxies `/api` from port `5173` to `http://127.0.0.1:4000`. `npm run preview --prefix web` serves the production build on port `4173` and does not configure that proxy.

Development တွင် `npm run dev:web` က port `5173` မှ `http://127.0.0.1:4000` သို့ `/api` ကို proxy လုပ်ပါသည်။ `npm run preview --prefix web` က production build ကို port `4173` ပေါ်တွင် ဝန်ဆောင်မှုပေးပြီး ထို proxy ကို မစီစဉ်ပါ။

In production, use the `web` image (Caddy) with `deploy/Caddyfile`: it serves the static build, reverse-proxies `/api/*` and `/ready` to `myat-kaung-api:4000`, and sets `X-Content-Type-Options`, `X-Frame-Options`, and `Referrer-Policy` headers.

Production တွင် `deploy/Caddyfile` နှင့်အတူ `web` image (Caddy) ကို သုံးပါ။ ၎င်းက static build ကို ဝန်ဆောင်မှုပေးပြီး `/api/*` နှင့် `/ready` ကို `myat-kaung-api:4000` သို့ reverse-proxy လုပ်ကာ `X-Content-Type-Options`၊ `X-Frame-Options` နှင့် `Referrer-Policy` header များကို သတ်မှတ်ပေးပါသည်။

## Receipt files · ပြေစာဖိုင်များ

When the API working directory is `server`, receipt bytes are stored in: / API working directory သည် `server` ဖြစ်ပါက ပြေစာ byte များကို အောက်ပါတွင် သိမ်းပါသည်:

- `server/var/receipts`
- `server/var/receipts-staging`

The API creates a directory when a receipt is saved. PostgreSQL custom dumps do not contain these files. In the api container these paths are named volumes under `/app/server/var/...`.

ပြေစာကို သိမ်းသည့်အခါ API က ဖိုင်တွဲကို ဖန်တီးပါသည်။ PostgreSQL custom dump များထဲတွင် ဤဖိုင်များ မပါဝင်ပါ။ api container တွင်မူ ဤလမ်းကြောင်းများသည် `/app/server/var/...` အောက်ရှိ named volume များ ဖြစ်ပါသည်။

## Backup · အရန်သိမ်းခြင်း

Keep database dumps and receipt copies together as one backup, stored outside the application source tree when possible.

Database dump နှင့် ပြေစာမိတ္တူကို တစ်စုတည်းသော backup အဖြစ် သိမ်းပါ။ ဖြစ်နိုင်ပါက application source tree အပြင်တွင် သိမ်းပါ။

1. Create a PostgreSQL custom-format dump of the application database. The admin API does this with `POST /api/backup` and JSON `{ "confirm": true }`. It runs `pg_dump --format=custom` and writes under `BACKUP_DIR` (default `server/var/backups`) as `backup_YYYYMMDDTHHMMSSZ.dump`. The same dump can be made with `pg_dump --format=custom --file <outside-path>.dump` using `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`, and `PGPASSWORD` in the environment. Do not put the password in the command text.
   Application database ၏ PostgreSQL custom-format dump ကို ဖန်တီးပါ။ Admin API က `POST /api/backup` နှင့် JSON `{ "confirm": true }` ဖြင့် ၎င်းကို လုပ်ဆောင်ပါသည်။ ၎င်းက `pg_dump --format=custom` ကို run ပြီး `BACKUP_DIR` အောက် (မူလက `server/var/backups`) တွင် `backup_YYYYMMDDTHHMMSSZ.dump` အဖြစ် ရေးပါသည်။ တူညီသော dump ကို environment တွင် `PGHOST`၊ `PGPORT`၊ `PGUSER`၊ `PGDATABASE` နှင့် `PGPASSWORD` တို့ကို သုံးပြီး `pg_dump --format=custom --file <outside-path>.dump` ဖြင့် ဖန်တီးနိုင်ပါသည်။ Password ကို command စာသားထဲတွင် မထည့်ပါနှင့်။
2. Copy `server/var/receipts` and `server/var/receipts-staging` into the same backup location. An empty directory is still part of the backup.
   `server/var/receipts` နှင့် `server/var/receipts-staging` ကို တူညီသော backup နေရာသို့ ကူးပါ။ ဖိုင်တွဲ ဗလာဖြစ်နေသည်ဖြစ်စေ backup ၏ အစိတ်အပိုင်းတစ်ခု ဖြစ်ပါသည်။

The dump does not include receipt files. Restoring only the dump leaves receipt bytes behind.

Dump ထဲတွင် ပြေစာဖိုင်များ မပါဝင်ပါ။ Dump ကိုသာ ပြန် restore လုပ်ပါက ပြေစာ byte များ ကျန်ရစ်ခဲ့ပါမည်။

### Daily copy to OneDrive (Windows) · OneDrive သို့ နေ့စဉ်ကူးခြင်း

`scripts/backup-onedrive.ps1` dumps the database and copies receipts into `OneDrive\MyatKaung-Backups`, keeping 30 dumps. It reads `server/.env`; check `server/var/logs/onedrive-backup.log` for `OK`. Use `-PgBin` if PostgreSQL 16 is installed elsewhere. The dumps are not encrypted, so turn on two-step verification for the account.

`scripts/backup-onedrive.ps1` သည် database dump ယူပြီး ပြေစာများနှင့်အတူ `OneDrive\MyatKaung-Backups` သို့ ကူးပါသည် (dump ၃၀ ခု သိမ်းပါသည်)။ `server/var/logs/onedrive-backup.log` တွင် `OK` ရ/မရ စစ်ပါ။ PostgreSQL 16 ကို အခြားနေရာတွင် တပ်ထားပါက `-PgBin` ကို သုံးပါ။ Dump များကို encrypt မလုပ်ထားသဖြင့် အကောင့်တွင် two-step verification ဖွင့်ပါ။

```
powershell -ExecutionPolicy Bypass -File .\scripts\backup-onedrive.ps1
```

Run it every day with Windows Task Scheduler. / Windows Task Scheduler ဖြင့် နေ့စဉ် run ပါ။

## Restore · ပြန်လည်တင်ခြင်း

Practice on a new empty database that is not `myat_kaung`, `myat_kaung_test`, or `myat_kaung_restore_check`.

`myat_kaung`၊ `myat_kaung_test` သို့မဟုတ် `myat_kaung_restore_check` မဟုတ်သော database အသစ် အလွတ်တစ်ခုပေါ်တွင်သာ လေ့ကျင့်ပါ။

1. Create that empty database. / ထို database အလွတ်ကို ဖန်တီးပါ။
2. Restore the custom dump into it with `pg_restore --dbname <disposable-database> --exit-on-error <dump-file>`. Do not add `--clean` unless you intend to drop objects already in that database. / Custom dump ကို `pg_restore --dbname <disposable-database> --exit-on-error <dump-file>` ဖြင့် ထို database ထဲသို့ ပြန် restore လုပ်ပါ။ ထို database ထဲရှိ object များကို ဖျက်လိုသည်ကလွဲလျှင် `--clean` ကို မထည့်ပါနှင့်။
3. Copy the receipt directories that were saved with that same dump back to `server/var/receipts` and `server/var/receipts-staging` only for the server you intend to run against the restored database. Stop writes to those directories before replacing them. / ထို dump နှင့်အတူ သိမ်းထားသော ပြေစာဖိုင်တွဲများကို restore လုပ်ထားသော database ကို run မည့် server အတွက်သာ `server/var/receipts` နှင့် `server/var/receipts-staging` သို့ ပြန်ကူးပါ။ အစားထိုးမပြုမီ ထိုဖိုင်တွဲများသို့ ရေးသားခြင်းကို ရပ်ပါ။
4. Point a disposable `DATABASE_URL` at the restored database and check `SELECT current_database()` before starting an API against it. / Disposable `DATABASE_URL` ကို restore လုပ်ထားသော database သို့ ညွှန်းပြီး API ကို စတင်မလုပ်မီ `SELECT current_database()` ဖြင့် စစ်ပါ။

The in-app restore route is `POST /api/backup/restore` with JSON `{ "confirm": "RESTORE", "file": "backup_YYYYMMDDTHHMMSSZ.dump" }`. The file must already be in the backup directory. Before restore, the API writes a `prerestore_...dump` of the current database; if that fails, restore does not run. The route then runs `pg_restore --clean --if-exists --no-owner --no-privileges` against the database in `DATABASE_URL`. That is destructive to the selected database, and it does not restore receipt files. Do not use it against a database you need to keep. Test it only against a separate disposable database.

In-app restore route မှာ `POST /api/backup/restore` ဖြစ်ပြီး JSON `{ "confirm": "RESTORE", "file": "backup_YYYYMMDDTHHMMSSZ.dump" }` ကို သုံးပါသည်။ ဖိုင်သည် backup ဖိုင်တွဲထဲတွင် ရှိပြီးသား ဖြစ်ရပါမည်။ Restore မလုပ်မီ API က လက်ရှိ database ၏ `prerestore_...dump` ကို ရေးပါသည်။ ၎င်း ကျရှုံးပါက restore ကို run မလုပ်ပါ။ ထို့နောက် route က `DATABASE_URL` ထဲရှိ database ကို `pg_restore --clean --if-exists --no-owner --no-privileges` ဖြင့် run ပါသည်။ ၎င်းသည် ရွေးထားသော database ကို ဖျက်ဆီးနိုင်ပြီး ပြေစာဖိုင်များကို ပြန် restore မလုပ်ပါ။ ထိန်းသိမ်းရန် လိုအပ်သော database ပေါ်တွင် မသုံးပါနှင့်။ သီးခြား disposable database ပေါ်တွင်သာ စမ်းပါ။

The in-app restore refuses a dump taken from a database with a different name. After restoring a backup made by an older version, run `npm run db:migrate` again.

Database အမည်မတူသော dump ကို app ထဲမှ restore လုပ်ခွင့် မပေးပါ။ ဗားရှင်းဟောင်း၏ backup ကို restore လုပ်ပြီးပါက `npm run db:migrate` ကို ပြန် run ပါ။

## Making a release · Release ထုတ်ခြင်း

1. `node scripts/pin-images.mjs` pins the base images by digest; commit the change. / Base image များကို digest ဖြင့် ပိတ်ပြီး commit လုပ်ပါ။
2. `node scripts/release-manifest.mjs`, then commit `RELEASE-MANIFEST.json`. / Manifest ထုတ်ပြီး commit လုပ်ပါ။
3. Push `main` and wait for CI to pass, then push a `v*` tag. CI checks the manifest on tags. / `main` ကို push ပြီး CI pass မှ `v*` tag ကို push ပါ။

## Dependency licenses · Dependency လိုင်စင်များ

[Dependency license inventory](docs/DEPENDENCY-LICENSES.csv) is generated from the three lockfiles. Consult each package for its full license and attribution notices.

[Dependency license inventory](docs/DEPENDENCY-LICENSES.csv) ကို lockfile သုံးခုမှ ထုတ်ယူထားပါသည်။ လိုင်စင်နှင့် attribution အကြောင်းကြားစာအပြည့်အစုံကို package တစ်ခုချင်းစီတွင် ကြည့်ပါ။

## Documentation · စာရွက်စာတမ်းများ

စာရွက်စာတမ်းအားလုံးကို [docs/README.md](docs/README.md) တွင် စုစည်းထားပါသည်။ စာရွက်တစ်ခုချင်းစီသည် English နှင့် မြန်မာ နှစ်ဘာသာတွဲ ဖြစ်ပါသည်။

All documentation is collected in [docs/README.md](docs/README.md). Every page is bilingual — English and Burmese.

### အသုံးပြုသူများအတွက် · For users

- [စတင်အသုံးပြုနည်း · Getting started](docs/GETTING-STARTED.my.md) — ကိုယ်ပိုင်ကွန်ပျူတာတွင် တပ်ဆင်ပြီး စတင်ခြင်း / Install and start on your own computer.
- [အသုံးပြုသူ လမ်းညွှန် · User guide](docs/USER-GUIDE.md) — မီနူးများ၊ role နှင့် ခွင့်ပြုချက်များ၊ ဆိုင်ဆက်တင်များ / Menus, roles and permissions, shop settings.
- [နေ့စဉ် လုပ်ငန်းစဉ် လမ်းညွှန် · Daily workflow](docs/DAILY-WORKFLOW.md) — မနက်စစ်ဆေးမှုမှ နေ့ပိတ်သိမ်းချိန်အထိ တစ်နေ့တာ အဆင့်ဆင့် / A full day step by step, from morning checks to end of day.
- [ပြဿနာဖြေရှင်းခြင်းနှင့် FAQ · Troubleshooting and FAQ](docs/TROUBLESHOOTING.md) — အဖြစ်များသော ပြဿနာများနှင့် မေးလေ့ရှိသောမေးခွန်းများ / Common problems and frequently asked questions.

### တင်သွင်းခြင်းနှင့် ထိန်းသိမ်းခြင်း · Deployment and operations

- [တင်သွင်းခြင်း လမ်းညွှန် · Deployment guide](docs/DEPLOYMENT.md) — Container နှင့် container မသုံးသော တင်သွင်းမှု၊ upgrade လုပ်ခြင်း / Container and non-container deployment, upgrading.
- [Migration လမ်းညွှန် · Migration guide](docs/MIGRATION.my.md) — Migration ၁၈ ခု၏ အစဉ်နှင့် အသေးစိတ် / The eighteen migrations in order, in detail.
- [ဖြန့်ချိရန် လမ်းညွှန် · Release guide](docs/RELEASE.my.md) — Release ထုတ်ရန် စစ်ဆေးရမည့်အချက်များ / Release checklist.
- [SECURITY.md](SECURITY.md) — လုံခြုံရေး မူဝါဒနှင့် သတင်းပို့ရန် လမ်းညွှန်ချက် / Security policy and reporting.
- [SECURITY-RISKS.md](docs/SECURITY-RISKS.md) — လုံခြုံရေးနှင့် dependency risk မှတ်တမ်းများ / Security and dependency risk records.

### Developer များအတွက် · For developers

- [Developer လမ်းညွှန် · Developer guide](docs/DEVELOPER-GUIDE.md) — Project ဖွဲ့စည်းပုံ၊ scripts၊ စမ်းသပ်ခြင်းနှင့် migration ရေးသားခြင်း / Project structure, scripts, testing and writing migrations.
- [API Reference](docs/API-REFERENCE.md) — Endpoint အားလုံး၏ စာရင်း / List of all endpoints.
- [CONTRIBUTING.md](CONTRIBUTING.md) — ပါဝင်ကူညီရန် လမ်းညွှန်ချက်များ / How to contribute.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — အသိုင်းအဝိုင်း စည်းကမ်းများ / Community rules.
- [DEPENDENCY-LICENSES.csv](docs/DEPENDENCY-LICENSES.csv) — Dependency လိုင်စင် စာရင်း / Dependency license inventory.
- [AI-assisted development သတိပေးချက် · AI-assisted development notice](docs/AI-DISCLAIMER.md) — AI/vibe coding ဖြင့် ရေးသားထားကြောင်းနှင့် အမှားရှိနိုင်ကြောင်း / Written with AI/vibe coding; may contain errors.
