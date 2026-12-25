# ပြဿနာဖြေရှင်းခြင်းနှင့် မေးလေ့ရှိသောမေးခွန်းများ · Troubleshooting and FAQ

ဤစာရွက်သည် အဖြစ်များသော ပြဿနာများကို ဖြေရှင်းနည်းနှင့် မကြာခဏမေးလေ့ရှိသော မေးခွန်းများကို စုစည်းထားပါသည်။ တပ်ဆင်ခြင်းဆိုင်ရာ ပြဿနာများကို [စတင်အသုံးပြုနည်း](GETTING-STARTED.my.md) နှင့် [တင်သွင်းခြင်း လမ်းညွှန်](DEPLOYMENT.md) တို့တွင်လည်း ကြည့်နိုင်ပါသည်။

This page collects fixes for common problems and answers to frequently asked questions. For installation problems, also see [Getting started](GETTING-STARTED.my.md) and the [Deployment guide](DEPLOYMENT.md).

## ပြဿနာဖြေရှင်းခြင်း · Troubleshooting

### Login မရပါ · Cannot log in

- Server တွင် `JWT_SECRET` ကို သတ်မှတ်ထားကြောင်း စစ်ပါ — အနည်းဆုံး ၃၂ လုံးရှိရမည်ဖြစ်ပြီး `change-me` မပါဝင်ရပါ။ မရှိပါက server စတင်ခြင်းတွင် fail ဖြစ်ပါသည်။ / Check `JWT_SECRET` is set on the server — at least 32 characters and must not contain `change-me`. Without it the server fails to start.
- စကားဝှက်ကို မေ့နေပါက Admin က **အသုံးပြုသူခွင့်** မှ ပြန်သတ်မှတ်ပေးနိုင်ပါသည်။ စကားဝှက်ပြောင်းလျှင် အဟောင်း JWT များကို `token_version` ဖြင့် ပိတ်ပါသည်။ / If a password is forgotten, an admin can reset it under **Users & permissions**. Changing a password increments `token_version` and invalidates old JWTs.
- Login ကြိုးစားမှု အကြိမ်ရေ အလွန်များပါက ခေတ္တ ပိတ်ထားနိုင်ပါသည် (rate limit သည် process မှတ်ဉာဏ်ထဲတွင် ရှိသည်)။ / Too many login attempts may be rate-limited (the limit lives in process memory).

### "စာရင်းဂျာနယ် ညှိနေပါသည်" · "Journal is syncing" message

Server စဖွင့်နေဆဲ (သို့မဟုတ် sync ကျရှုံးနေဆဲ) ဖြစ်နိုင်ပါသည်။ `/ready` က `200` ပြန်ပေးပါက အသင့်ဖြစ်ပြီ ဖြစ်ပါသည်။ ဆက်လက်ဖြစ်နေပါက server log ကို စစ်ပါ။ `/health` သည် process ရှင်နေကြောင်းကိုသာ ပြပြီး ဂျာနယ်ညှိပြီးကြောင်း မပြပါ။

The server may still be starting (or sync may have failed). When `/ready` returns `200` the API is ready. If it persists, check the server log. `/health` only reports that the process is alive; it does not mean journals are reconciled.

### စာမျက်နှာ မမြင်ရပါ · A page or menu item is missing

Tab များနှင့် လုပ်ဆောင်ချက်များသည် role နှင့် module ခွင့်ပြုချက်အပေါ် မူတည်ပါသည်။ Admin က **အသုံးပြုသူခွင့်** မှ သင်၏ module ခွင့်ပြုချက် (`none` / `view` / `edit`) နှင့် အတန်းအလိုက် ခွင့်ပြုချက် (`all` / `own`) ကို စစ်ပေးပါ။ `READ_ONLY` အသုံးပြုသူသည် ဘာကိုမှ မပြင်နိုင်ပါ။

Tabs and commands depend on your role and module permissions. Ask an admin to check your module access (`none` / `view` / `edit`) and row scope (`all` / `own`) under **Users & permissions**. A `READ_ONLY` user cannot edit anything.

### လက်ကျန် မလောက်ပါ (BLOCK) · Not enough stock (BLOCK)

ဆိုင်ဆက်တင်၏ `negativeStockMode` ကို စစ်ပါ — `BLOCK` ဆိုလျှင် လက်ကျန်ထက် ပို၍ ရောင်းခွင့် မပြုပါ၊ `WARN` ဆိုလျှင် သတိပေးပြီး ဆက်လုပ်နိုင်ပါသည်၊ `ALLOW` ဆိုလျှင် အနုတ်လက်ကျန်ကို ခွင့်ပြုပါသည်။ ဂိုဒေါင်မှန်ကို ရွေးထားကြောင်းနှင့် အဖွင့်လက်ကျန် ထည့်သွင်းထားကြောင်းလည်း စစ်ပါ။

Check the shop setting `negativeStockMode` — `BLOCK` prevents selling more than is in stock, `WARN` warns but allows it, and `ALLOW` permits negative stock. Also confirm the correct warehouse is selected and opening stock was entered.

### Backup မရပါ · Backup fails

- `pg_dump` ကို `PATH` ထဲမှာ တွေ့နိုင်ကြောင်း စစ်ပါ (Windows တွင် `Program Files\PostgreSQL\<version>\bin` အောက်မှာလည်း ရှာပါသည်)။ / Check `pg_dump` is findable on `PATH` (on Windows it is also looked up under `Program Files\PostgreSQL\<version>\bin`).
- `BACKUP_DIR` ကို သတ်မှတ်ထားပါက ထို directory ရေးနိုင်ကြောင်း စစ်ပါ။ မူလက `server/var/backups` ဖြစ်ပါသည်။ / If `BACKUP_DIR` is set, check that directory is writable. The default is `server/var/backups`.
- Backup တွင် database dump သာ ပါဝင်ပြီး ပြေစာဖိုင်များ မပါဝင်ပါ — ပြေစာဖိုင်တွဲများကို သီးခြား ကူးသိမ်းပါ။ / A backup contains only the database dump, not receipt files — copy the receipt folders separately.

### Restore မလုပ်မီ သတိထားရန် · Before restoring

In-app restore သည် `pg_restore --clean --if-exists` ဖြင့် ရွေးထားသော database ကို အစားထိုးပြီး ပြေစာဖိုင်များကို ပြန် restore မလုပ်ပါ။ disposable database တွင်သာ စမ်းပါ။ Restore မလုပ်မီ API က `prerestore_...dump` ကို အရင်ရေးပါသည် — ၎င်း ကျရှုံးပါက restore ကို မလုပ်ပါ။

In-app restore replaces the selected database with `pg_restore --clean --if-exists` and does not restore receipt files. Practise only on a disposable database. Before restoring, the API writes a `prerestore_...dump`; if that fails, restore does not run.

### Migration fail ဖြစ်ပါသည် · Migration fails

- `npm run db:migrate:status` ဖြင့် အခြေအနေကို စစ်ပါ။ / Check status with `npm run db:migrate:status`.
- `check_constraints` မတင်မီ `docs/CHECK-PRECHECK.sql` ကို run ပြီး မကိုက်ညီသော အတန်းများကို ပြင်ပါ။ Migration fail ဖြစ်ပါက ဒေတာကို မပြင်ပါ။ / Run `docs/CHECK-PRECHECK.sql` before `check_constraints` and fix non-conforming rows. A failed migration does not modify data.
- အမြဲတမ်း backup ယူထားပါ — fail ဖြစ်လျှင် backup မှ ပြန်ထားပါ။ / Always take a backup first — on failure, restore from backup.
- Production တွင် `db:push` ကို မသုံးပါနှင့်။ / Never use `db:push` in production.

### Browser မှ API မရပါ · Browser cannot reach the API

- Development: `npm run dev:web` က port `5173` မှ `http://127.0.0.1:4000` သို့ `/api` ကို proxy လုပ်ပါသည်။ `npm run preview` က ထို proxy ကို မစီစဉ်ပါ။ / Development: `npm run dev:web` proxies `/api` from port `5173` to `http://127.0.0.1:4000`. `npm run preview` does not configure that proxy.
- Production: `WEB_ORIGIN` ကို browser origin ဖြင့် သတ်မှတ်ပါ။ Caddy/reverse proxy က `/api` ကို API သို့ ပို့ပေးနေကြောင်း စစ်ပါ။ API port `4000` ကို အင်တာနက်ပေါ်တွင် တိုက်ရိုက် မထုတ်ပြန်ပါနှင့်။ / Production: set `WEB_ORIGIN` to your browser origin. Confirm Caddy/the reverse proxy forwards `/api` to the API. Never publish API port `4000` directly to the internet.

## မေးလေ့ရှိသော မေးခွန်းများ · FAQ

### ဤ project ကို အခမဲ့ သုံးနိုင်ပါသလား · Is this project free to use?

ဟုတ်ကဲ့။ မူရင်း code ကို AGPL-3.0-or-later လိုင်စင်ဖြင့် ဖြန့်ချိထားပါသည်။ အသေးစိတ်ကို [LICENSE](../LICENSE) တွင် ကြည့်ပါ။

Yes. The original code is released under AGPL-3.0-or-later. See [LICENSE](../LICENSE).

### ပြင်ဆင်ပြီး ပြန်ဖြန့်လျှင် ဘာလုပ်ရမလဲ · What must I do if I redistribute a modified version?

ပြင်ဆင်ထားသော version ကို ဖြန့်ဝေပါက သက်ဆိုင်ရာ source code ကို လိုင်စင်အတိုင်း ရယူနိုင်အောင် ပေးရပါမည်။ ကွန်ရက်မှတစ်ဆင့် အသုံးပြုခွင့်ပေးပါကလည်း ထို version ၏ source code ကို ရယူနိုင်စေရပါမည်။ ကိုယ်တိုင်သာ အသုံးပြုသော ပြင်ဆင်မှုကို ထုတ်ပြန်ရန် မလိုပါ။

If you distribute a modified version, you must let recipients obtain the corresponding source code under the license. If you let users interact with it over a network, they must also be able to obtain that version's source code. A modification you use only yourself does not need to be published.

### ငွေကြေးနှင့် အရေအတွက်ကို ဘယ်လို သိမ်းပါသလဲ · How are money and quantities stored?

ငွေကြေးသည် `DECIMAL(18,2)`၊ အရေအတွက်သည် `DECIMAL(18,6)` ဖြစ်ပါသည်။ Floating point သို့ မပြောင်းပါနှင့်။

Money is `DECIMAL(18,2)` and quantities are `DECIMAL(18,6)`. Never convert them to floating point.

### Server စဖွင့်ချိန်တွင် ဘာဖြစ်ပါသလဲ · What happens when the server starts?

`ensureInventoryLocations()` သာ run ပြီး seed ဂိုဒေါင်လေးခုကို စစ်ကာ မရှိသေးသောဂိုဒေါင်ကိုသာ ထည့်ပါသည်။ ဂျာနယ်ကို ပြန်မတည်ဆောက်ပါ၊ FIFO ကိုလည်း ပြန်မကစားပါ။ Login rate limit သည် process မှတ်ဉာဏ်ထဲတွင် ရှိပြီး ဂျာနယ်နံပါတ်ကို PostgreSQL advisory lock ဖြင့် ကာကွယ်ထားပါသည်။

Only `ensureInventoryLocations()` runs: it checks the four seed locations and inserts only missing ones. Journals are not rebuilt and FIFO is not replayed. The login rate limit lives in process memory, and journal numbers are protected with a PostgreSQL advisory lock.

### စမ်းသပ်ရန် database ကို ဘယ်လို သုံးရမလဲ · How do I use the test database?

`myat_kaung_test` သည် `npm test` အတွက်သာ ဖြစ်ပါသည်။ Host သည် `localhost`/`127.0.0.1`၊ port `5432`၊ database အမည် `myat_kaung_test` အတိအကျ ဖြစ်ရပါမည်။ `pretest` သည် `TEST_DATABASE_URL` ပေါ်မှာသာ `prisma migrate deploy` လုပ်ပါသည်။ Fresh deployment အတွက် မသုံးပါနှင့်။

`myat_kaung_test` is for `npm test` only. The host must be `localhost`/`127.0.0.1`, port `5432`, and the database name exactly `myat_kaung_test`. The `pretest` step runs `prisma migrate deploy` against `TEST_DATABASE_URL` only. Never use it for a fresh deployment.

### ဘောက်ချာများကို ဘယ်လို ရိုက်နှိပ်ရမလဲ · How do I print vouchers?

Admin သည် **အရောင်း > ဘောက်ချာပုံစံ** မှ ရိုက်နှိပ်ပုံစံကို ပြင်ဆင်နိုင်ပါသည်။ Browser မှ print လုပ်ပါက မီနူးနှင့် status bar ကို မပြရန် စီစဉ်ထားပါသည်။

An admin can adjust the print layout under **Sales > Voucher print layout**. Printing from the browser hides the menu and status bar.

### အကူအညီ လိုပါက ဘယ်မှာမေးရမလဲ · Where do I get help?

GitHub repository ၏ Issues တွင် မေးနိုင်ပါသည်။ လုံခြုံရေးဆိုင်ရာ ပြဿနာများကိုမူ [SECURITY](../SECURITY.md) ပါ လမ်းညွှန်ချက်အတိုင်း သီးခြား သတင်းပို့ပါ။

Open an issue on the GitHub repository. For security issues, follow the instructions in [SECURITY](../SECURITY.md) and report privately.
