# Accepted Security Risks · လက်ခံထားသော လုံခြုံရေး Risk များ

Last reviewed: 2026-12-25. Audit source: `npm audit` for root, `server`, and `web` on 2026-12-25 (root: 0 vulnerabilities, web: 0, server: 0 after the fixes below). Re-run `npm audit` in each package before every release and update this file when the status changes.

နောက်ဆုံးပြန်လည်သုံးသပ်ချိန်: 2026-12-25။ Audit ရင်းမြစ်: 2026-12-25 တွင် root၊ `server` နှင့် `web` အတွက် `npm audit` (root: 0 vulnerabilities၊ web: 0၊ server: အောက်ပါ ပြင်ဆင်ချက်များအပြီးတွင် 0)။ Release မထုတ်မီ package တစ်ခုချင်းစီတွင် `npm audit` ကို ပြန် run ပြီး အခြေအနေ ပြောင်းလဲပါက ဤဖိုင်ကို update လုပ်ပါ။

There are currently no accepted unresolved advisories. The entries below are kept as a record of advisories that affected this project during the 2026-12-25 open-source audit, how they were fixed, and how the fix was verified. Do not re-open them unless a future `npm audit` lists them again.

လက်ရှိတွင် လက်ခံထားသော မရှင်းရသေးသည့် advisory မရှိပါ။ အောက်ပါ မှတ်တမ်းများသည် 2026-12-25 open-source audit အတွင်း ဤ project ကို ထိခိုက်ခဲ့သော advisory များ၊ ၎င်းတို့ကို မည်သို့ ပြင်ဆင်ခဲ့သည်နှင့် ပြင်ဆင်ချက်ကို မည်သို့ အတည်ပြုခဲ့သည်တို့ကို မှတ်တမ်းတင်ထားခြင်း ဖြစ်ပါသည်။ အနာဂတ် `npm audit` တွင် ပြန်လည်ပေါ်ပေါက်လာမှသာ ပြန်ဖွင့်ပါ။

## GHSA-7589-6fvf-x4pw: Effect `Schema.TemplateLiteral` ReDoS — FIXED via override

- **Status:** Fixed on 2026-12-25. Previously accepted/unresolved on Prisma 7.10.1 (recorded 2026-11-29, reassessed 2026-12-25).
- **အခြေအနေ:** 2026-12-25 တွင် ပြင်ဆင်ပြီးဖြစ်သည်။ ယခင်က Prisma 7.10.1 ပေါ်တွင် လက်ခံထားပြီး/မရှင်းရသေးသော အခြေအနေဖြစ်ခဲ့သည် (2026-11-29 တွင် မှတ်တမ်းတင်ထားပြီး 2026-12-25 တွင် ပြန်လည်သုံးသပ်သည်)။
- **Affected dependency path:** `prisma@7.10.1` → `@prisma/config@7.10.1` → `effect@3.20.0` (exact pin). Affected range: Effect `<=3.22.0` (CVE-2026-121707, CWE-1333). Patched in `3.22.1`.
- **ထိခိုက်သော dependency လမ်းကြောင်း:** `prisma@7.10.1` → `@prisma/config@7.10.1` → `effect@3.20.0` (exact pin)။ ထိခိုက်သော range: Effect `<=3.22.0` (CVE-2026-121707, CWE-1333)။ `3.22.1` တွင် patch လုပ်ထားသည်။
- **Fix:** `server/package.json` now declares an npm override `"effect": "3.22.6"` (the latest patched 3.x release; the 4.x line is a separate major). `npm ls` reports `effect@3.22.6 overridden` under `@prisma/config@7.10.1`.
- **ပြင်ဆင်ချက်:** `server/package.json` တွင် npm override `"effect": "3.22.6"` ကို ထည့်ထားသည် (patch လုပ်ထားသော နောက်ဆုံး 3.x release ဖြစ်ပြီး 4.x line သည် သီးခြား major ဖြစ်ပါသည်)။ `npm ls` က `@prisma/config@7.10.1` အောက်တွင် `effect@3.22.6 overridden` ဟု ပြပါသည်။
- **Why this is safe here:** `effect` is only a transitive dependency of the Prisma CLI config loader (`@prisma/config`). It is a `devDependency`-only path (`prisma` CLI), is absent from `npm ls --omit=dev`, and no production source file imports `effect`. The override stays within the same Effect 3.x major line that `@prisma/config@7.10.1` was built against.
- **ဤနေရာတွင် အဘယ်ကြောင့် လုံခြုံသနည်း:** `effect` သည် Prisma CLI config loader (`@prisma/config`) ၏ transitive dependency သာ ဖြစ်ပါသည်။ `devDependency`-only လမ်းကြောင်း (`prisma` CLI) ဖြစ်ပြီး `npm ls --omit=dev` ထဲတွင် မပါဝင်ပါ၊ production source ဖိုင်တစ်ခုမျှ `effect` ကို import မလုပ်ပါ။ Override သည် `@prisma/config@7.10.1` တည်ဆောက်ထားသော Effect 3.x major line ထဲမှာပဲ ရှိနေပါသည်။
- **Verification (2026-12-25):** `npm audit --prefix server` reports 0 vulnerabilities; `prisma generate`, `prisma validate` ("schema is valid"), and `npm run build` (`tsc`, emits `dist/index.js`) all pass. `prisma format` was run during testing and its whitespace-only reformatting of `schema.prisma` was reverted, so the schema is unchanged.
- **အတည်ပြုချက် (2026-12-25):** `npm audit --prefix server` တွင် 0 vulnerabilities ဟု ပြပါသည်။ `prisma generate`၊ `prisma validate` ("schema is valid") နှင့် `npm run build` (`tsc`၊ `dist/index.js` ထုတ်ပေးသည်) အားလုံး အောင်မြင်ပါသည်။ စမ်းသပ်စဉ်က `prisma format` ကို run ခဲ့ပြီး `schema.prisma` ၏ whitespace-only ပြန်လည်ပုံစံချခြင်းကို ပြန်လည်မူလအတိုင်း ပြင်ထားသောကြောင့် schema မပြောင်းလဲပါ။
- **Note on Prisma 8:** Prisma `8.0.1` (first stable Prisma 8, 2026-12-22) is a new platform CLI (`contract emit`, `orm` config sections) and there is no `@prisma/client@8.0.1`/`@prisma/adapter-pg@8.0.1`; migrating to it remains a separate platform project and is no longer required to clear this advisory.
- **Prisma 8 အပေါ် မှတ်ချက်:** Prisma `8.0.1` (ပထမဆုံး stable Prisma 8၊ 2026-12-22) သည် platform CLI အသစ်ဖြစ်ပြီး (`contract emit`၊ `orm` config sections) `@prisma/client@8.0.1`/`@prisma/adapter-pg@8.0.1` မရှိပါ။ ၎င်းသို့ ပြောင်းခြင်းသည် သီးခြား platform project တစ်ခုအဖြစ်သာ ကျန်ရှိပြီး ဤ advisory ကို ရှင်းရန် မလိုအပ်တော့ပါ။

## GHSA-f763-mv98-7rv9: mysql2 SQL injection (`NO_BACKSLASH_ESCAPES`) — FIXED via override

- **Status:** Fixed on 2026-12-25. / **အခြေအနေ:** 2026-12-25 တွင် ပြင်ဆင်ပြီးဖြစ်သည်။
- **Affected dependency path:** `prisma@7.10.1` → `mysql2@3.24.4` (exact pin; affected `<=3.24.6`, CVSS 7.4, CWE-89). / **ထိခိုက်သော dependency လမ်းကြောင်း:** `prisma@7.10.1` → `mysql2@3.24.4` (exact pin၊ ထိခိုက်သော range `<=3.24.6`၊ CVSS 7.4၊ CWE-89)။
- **Fix:** `server/package.json` now declares `"mysql2": "3.27.0"` in `overrides`. `npm ls` reports `mysql2@3.27.0 overridden` under `prisma@7.10.1`. / **ပြင်ဆင်ချက်:** `server/package.json` တွင် `overrides` ၌ `"mysql2": "3.27.0"` ကို ထည့်ထားသည်။ `npm ls` က `prisma@7.10.1` အောက်တွင် `mysql2@3.27.0 overridden` ဟု ပြပါသည်။
- **Why this is safe here:** Myat-Kaung uses PostgreSQL via `@prisma/adapter-pg`; `mysql2` is only a transitive dependency of the Prisma CLI, is absent from `npm ls --omit=dev`, and no production source file imports `mysql2`. The override stays within the mysql2 3.x line. / **ဤနေရာတွင် အဘယ်ကြောင့် လုံခြုံသနည်း:** Myat-Kaung သည် `@prisma/adapter-pg` မှတစ်ဆင့် PostgreSQL ကို သုံးပါသည်။ `mysql2` သည် Prisma CLI ၏ transitive dependency သာ ဖြစ်ပြီး `npm ls --omit=dev` ထဲတွင် မပါဝင်ပါ၊ production source ဖိုင်တစ်ခုမျှ `mysql2` ကို import မလုပ်ပါ။ Override သည် mysql2 3.x line ထဲမှာပဲ ရှိနေပါသည်။
- **Verification (2026-12-25):** Same checks as above — audit 0, generate/validate/build pass. / **အတည်ပြုချက် (2026-12-25):** အထက်ပါ စစ်ဆေးမှုများအတိုင်းပင် — audit 0၊ generate/validate/build အောင်မြင်သည်။

## GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f: cross-spawn command/argument injection on Windows — FIXED

- **Status:** Fixed on 2026-12-25 via non-breaking `npm audit fix` in `server` (`cross-spawn 7.0.6 → 7.1.2`). No `--force` was used. / **အခြေအနေ:** 2026-12-25 တွင် `server` ထဲက non-breaking `npm audit fix` မှတစ်ဆင့် ပြင်ဆင်ပြီးဖြစ်သည် (`cross-spawn 7.0.6 → 7.1.2`)။ `--force` ကို မသုံးခဲ့ပါ။
- **Verification:** `npm audit --prefix server` no longer lists `cross-spawn`. / **အတည်ပြုချက်:** `npm audit --prefix server` တွင် `cross-spawn` ကို မပြတော့ပါ။

## GHSA-rfgr-cjwv-66j6: node-semver ReDoS in range parsing — FIXED

- **Status:** Fixed on 2026-12-25 via the same non-breaking `npm audit fix` in `server` (`semver 7.7.4 → 7.8.6`). No `--force` was used. / **အခြေအနေ:** 2026-12-25 တွင် တူညီသော non-breaking `npm audit fix` မှတစ်ဆင့် `server` ထဲတွင် ပြင်ဆင်ပြီးဖြစ်သည် (`semver 7.7.4 → 7.8.6`)။ `--force` ကို မသုံးခဲ့ပါ။
- **Verification:** `npm audit --prefix server` no longer lists `semver`. / **အတည်ပြုချက်:** `npm audit --prefix server` တွင် `semver` ကို မပြတော့ပါ။

## Test coverage note · စမ်းသပ်မှု အကျုံးဝင်မှု မှတ်ချက်

Server unit tests were run on 2026-12-25 without a database: 44 of 50 passed. The 6 failures were environment-related, not caused by the overrides: three files require `DATABASE_URL`/`TEST_DATABASE_URL` at import time (they pass when those variables are set), one imports the web app's `xlsx` module (needs `web` dependencies installed), and one receipt-file test needs hard-link support in the sandbox temp directory (`EPERM`). The full integration suite still needs to be run against a disposable `myat_kaung_test` PostgreSQL database before tagging a release (step 3 below); the sandbox could not reach the local PostgreSQL server on port 5432.

Server unit test များကို 2026-12-25 တွင် database မပါဘဲ run ခဲ့ရာ ၅၀ ထဲမှ ၄၄ ခု အောင်မြင်ခဲ့သည်။ ကျရှုံးမှု ၆ ခုမှာ override များကြောင့် မဟုတ်ဘဲ ပတ်ဝန်းကျင်ကြောင့် ဖြစ်ပါသည်။ ဖိုင်သုံးခုသည် import လုပ်ချိန်တွင် `DATABASE_URL`/`TEST_DATABASE_URL` လိုအပ်သည် (ထို variable များကို သတ်မှတ်ပါက အောင်မြင်သည်)၊ တစ်ခုသည် web app ၏ `xlsx` module ကို import လုပ်သည် (`web` dependencies တပ်ဆင်ထားရန် လိုအပ်သည်)၊ receipt-file test တစ်ခုသည် sandbox temp directory တွင် hard-link support လိုအပ်သည် (`EPERM`)။ Release tag မတင်မီ disposable `myat_kaung_test` PostgreSQL database ပေါ်တွင် integration suite အပြည့်အစုံကို run ရပါမည် (အောက်ပါ အဆင့် ၃ ကို ကြည့်ပါ)။ Sandbox သည် port 5432 ရှိ local PostgreSQL server သို့ မရောက်ရှိနိုင်ခဲ့ပါ။

## Release gate · Release မထုတ်မီ စစ်ဆေးချက်များ

Before tagging a public release: / Public release tag မတင်မီ:

1. Run `npm audit` in root, `server`, and `web` (use `npm.cmd` on Windows if `npm.ps1` is blocked by execution policy) and record the results. Expected on 2026-12-25: all zero. / Root၊ `server` နှင့် `web` တို့တွင် `npm audit` ကို run ပါ (Windows တွင် `npm.ps1` ကို execution policy က ပိတ်ထားပါက `npm.cmd` ကို သုံးပါ) နှင့် ရလဒ်များကို မှတ်တမ်းတင်ပါ။ 2026-12-25 အတွက် မျှော်လင့်ထားသည့်အတိုင်း အားလုံး သုညဖြစ်ရပါမည်။
2. Confirm every remaining advisory is either fixed or listed in this file with an up-to-date decision. / ကျန်ရှိနေသော advisory အားလုံးသည် ပြင်ဆင်ပြီးဖြစ်ကြောင်း သို့မဟုတ် နောက်ဆုံးဆုံးဖြတ်ချက်နှင့်အတူ ဤဖိုင်ထဲတွင် စာရင်းပြုထားကြောင်း အတည်ပြုပါ။
3. Confirm the server test suite passes against a disposable `myat_kaung_test` database. Never run tests against a production database. / Server test suite သည် disposable `myat_kaung_test` database ပေါ်တွင် အောင်မြင်ကြောင်း အတည်ပြုပါ။ Production database ပေါ်တွင် စမ်းသပ်မှုများကို ဘယ်တော့မှ မလုပ်ပါနှင့်။
4. Regenerate `docs/DEPENDENCY-LICENSES.csv` and `RELEASE-MANIFEST.json` in the public-release copy from the final lockfiles (see `scripts/regen-release-metadata.mjs`). / Public-release copy ထဲရှိ `docs/DEPENDENCY-LICENSES.csv` နှင့် `RELEASE-MANIFEST.json` ကို နောက်ဆုံး lockfile များမှ ပြန်ထုတ်ပါ (`scripts/regen-release-metadata.mjs` ကို ကြည့်ပါ)။
