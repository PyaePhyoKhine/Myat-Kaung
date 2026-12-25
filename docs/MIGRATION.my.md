# ဒေတာဘေ့စ် migration · Database migrations

Schema ကို `server/prisma/schema.prisma` မှာ ထားသည်။ Production database သို့ migration တင်ရန် `server` ဖိုဒါထဲက `npx prisma migrate deploy` ကိုသာ သုံးပါ။ `npm run db:push` (`prisma db push`) ကို production မှာ မသုံးပါနှင့်။ `db push` သည် migration မှတ်တမ်း မကျန်ဘဲ schema ကို တိုက်ရိုက်ညှိပြီး ဒေတာဖျက်နိုင်သော ပြောင်းလဲမှုကို မေးခွန်းမရှိဘဲ လုပ်နိုင်သည်။

The schema lives in `server/prisma/schema.prisma`. To migrate a production database, use only `npx prisma migrate deploy` from the `server` folder. Never use `npm run db:push` (`prisma db push`) in production: `db push` adjusts the schema directly without leaving a migration record and can apply data-destroying changes without asking.

Root ဖိုဒါက `npm run db:migrate` သည် `server` ထဲမှာ `prisma migrate deploy` ကို ခေါ်သည်။ အခြေအနေကြည့်ရန် `server` ထဲမှာ `npx prisma migrate status` သို့မဟုတ် root မှာ `npm run db:migrate:status` ကို သုံးပါ။

From the root folder, `npm run db:migrate` calls `prisma migrate deploy` inside `server`. To check status, use `npx prisma migrate status` inside `server` or `npm run db:migrate:status` from the root.

ဒီလမ်းညွှန်သည် လက်ရှိ migration ဖိုင်များနှင့် server စဖွင့်ပုံကို ဖော်ပြသည်။ လမ်းညွှန်ထဲက စာသားကို ဗလာ database ပေါ်မှာ အလိုအလျောက် စမ်းသပ်ထားသည်ဟု မယူဆပါနှင့်။ စမ်းသပ်ချက်ကို deployment အစီရင်ခံစာမှာ သီးခြားဖော်ပြသည်။

This guide describes the current migration files and how the server starts. Do not assume the text in this guide has been automatically tested on an empty database; test evidence is reported separately in the deployment report.

## Migration ဆယ့်ခြောက်ခု · The sixteen migrations

အောက်ပါအစဉ်သည် ဖိုင်အမည်အတိုင်းဖြစ်ပြီး `prisma migrate deploy` တင်သော အစဉ်ဖြစ်သည်။

The order below follows the file names and is the order `prisma migrate deploy` applies them.

1. `20251127000000_init` — အသုံးပြုသူ၊ အဝယ်၊ အရောင်း၊ ပစ္စည်း၊ ဂိုဒေါင်၊ စာရင်းဇယားနှင့် ဂျာနယ်ဇယားများကို ဖန်တီးသည်။ / Creates users, purchases, sales, items, warehouses, chart-of-accounts and journal tables.
2. `20251127130000_fifo_opening_stock` — အဖွင့်ကုန်လက်ကျန်၊ FIFO အလွှာနှင့် FIFO ခွဲဝေချက်ဇယားများကို ထပ်ထည့်သည်။ ရှိပြီးသား အဝယ်၊ အရောင်း၊ ငွေပေး၊ stock လိုင်းများကို မဖျက်ပါ။ / Adds opening stock, FIFO layers and FIFO allocation tables. Does not delete existing purchase, sale, payment, or stock lines.
3. `20251127140000_min_qty_shop_setting` — `items.min_qty` နှင့် `shop_settings` ဇယားကို ထပ်ထည့်သည်။ ရှိပြီးသားအတန်းကို မပြင်ပါ။ တန်ဖိုးမထားရင် အနည်းဆုံးအောက်ကျသတိပေးချက်နှင့် ရက်ကျော်စာရင်း မပြပါ။ / Adds `items.min_qty` and the `shop_settings` table. Does not modify existing rows. When unset, no low-stock warning and no overdue-days report are shown.
4. `20251127150000_cash_returns_adjustments` — ငွေသား/ဘဏ်၊ အသုံးစရိတ်၊ ပြေစာဇယား၊ ဘဏ်စာရင်းညှိချက်၊ အဖွင့်ပေးရန်နှင့် အရောင်း/အဝယ်ပြန်အမ်းကို ထပ်ထည့်သည်။ ရှိပြီးသား voucher ပမာဏအသစ်များကို သုညဟု သတ်မှတ်သည်။ / Adds cash/bank, expenses, receipt tables, bank reconciliation, opening payables, and sale/purchase returns. New fields on existing vouchers are set to zero.
5. `20261128043000_opening_stock_qty_base` — `opening_stock_lines.qty_base` ကို `DECIMAL(18,6)` အဖြစ် ထပ်ထည့်သည်။ ရှိပြီးသားလိုင်းကို ထိုအချိန်က ယူနစ်ပြောင်းနှုန်းဖြင့် ဖြည့်ပြီးနောက် `NOT NULL` လုပ်သည်။ ဒီကော်လံသည် တင်သည့်အချိန်က အခြေခံအရေအတွက် snapshot ဖြစ်သည်။ နောက်မှ ယူနစ်ပြောင်းနှုန်းပြင်လျှင် ဒီ snapshot ကို ပြန်မရေးပါ။ / Adds `opening_stock_lines.qty_base` as `DECIMAL(18,6)`. Existing lines are filled with the unit-conversion rate at that time, then made `NOT NULL`. This column is a snapshot of the base quantity at migration time; later conversion-rate edits do not rewrite it.
6. `20261128043100_seed_chart_if_missing` — မရှိသေးသော စာရင်းကုဒ်၊ seed ဂိုဒေါင်လေးခုနှင့် default ငွေသားအကောင့်ကို ထည့်သည်။ ရှိပြီးသားအတန်း၏ အမည်၊ အမျိုးအစား၊ role သို့မဟုတ် လက်ကျန်ကို မပြင်ပါ။ / Inserts missing chart accounts, the four seed locations, and the default cash account. Does not modify the name, type, role, or balance of existing rows.
7. `20261201162300_expense_receipt_status_sha256` — `expense_receipts.status` (`TEXT NOT NULL`, default `READY`) နှင့် nullable `sha256` ကို ထပ်ထည့်သည်။ `stored_name` အတွက် unique index နှင့် `status` အတွက် index ထည့်သည်။ `stored_name` ထပ်နေလျှင် migration ရပ်ပြီး ပြေစာအတန်းကို မပြင်ပါ။ / Adds `expense_receipts.status` (`TEXT NOT NULL`, default `READY`) and a nullable `sha256`. Adds a unique index on `stored_name` and an index on `status`. If `stored_name` values collide, the migration stops and receipt rows are not modified.
8. `20261203120000_user_token_version` — `users.token_version` (`INTEGER NOT NULL`, default `0`) ကို ထပ်ထည့်သည်။ စကားဝှက်ပြောင်းသောအခါ တန်ဖိုးတက်ပြီး အဟောင်း JWT များကို ပိတ်ရန် သုံးသည်။ / Adds `users.token_version` (`INTEGER NOT NULL`, default `0`). It increments on password change and is used to invalidate old JWTs.
9. `20261203130000_audit_log_user_set_null` — `audit_logs.user_id` ကို nullable လုပ်ပြီး `ON DELETE SET NULL` သို့ ပြောင်းသည်။ `user_email` snapshot ကော်လံကို ထပ်ထည့်သည်။ အသုံးပြုသူဖျက်လျှင် စာရင်းမှတ်တမ်းမပျက်ပါ။ / Makes `audit_logs.user_id` nullable with `ON DELETE SET NULL` and adds a `user_email` snapshot column. Deleting a user does not delete audit history.
10. `20261203140000_check_constraints` — အရောင်း/အဝယ်လိုင်း `quantity > 0`၊ `discount_percent` 0..100၊ `unit_price >= 0`၊ ငွေပေး `amount > 0`၊ ဂျာနယ်လိုင်း debit/credit စည်းမျဉ်း CHECK များကို ထည့်သည်။ မကိုက်ညီသော ရှိပြီးသားအတန်းရှိလျှင် migration fail ဖြစ်သည် (ဒေတာမပြင်ပါ)။ တင်မီ `docs/CHECK-PRECHECK.sql` ကို run ပါ။ / Adds CHECK constraints: sale/purchase line `quantity > 0`, `discount_percent` 0..100, `unit_price >= 0`, payment `amount > 0`, and journal-line debit/credit rules. If non-conforming rows exist, the migration fails (data is not modified). Run `docs/CHECK-PRECHECK.sql` before deploying.
11. `20261216023306_add_line_book_order` — အရောင်း/အဝယ်လိုင်းတွင် `book_order` ကို ထပ်ထည့်သည်။ ရှိပြီးသားလိုင်းကို မပြင်ပါ။ / Adds `book_order` to sale/purchase lines. Does not modify existing lines.
12. `20261221120000_shop_settings_loans_cash` — ဆိုင်ဆက်တင် `negative_stock_mode` / `default_date_mode` / `default_settlement`၊ အသုံးပြုသူ `last_used_voucher_date`၊ အရောင်းလိုင်း ယာယီကုန်ကျ၊ ပြန်အမ်း `refund_date` နှင့် `applied_to_transaction_id`၊ ချေး voucher/line ဇယားများကို ထည့်သည်။ `money_account_id` ဗလာဖြစ်သော ငွေပေး/ငွေရ/အဖွင့်ပေး/ပြန်အမ်းများကို ပင်မငွေသားအကောင့်သို့ ဖြည့်သည်။ ဂျာနယ်လိုင်း၏ စာရင်းအကောင့်ကို မပြောင်းပါ။ / Adds shop settings `negative_stock_mode` / `default_date_mode` / `default_settlement`, user `last_used_voucher_date`, provisional sale-line cost, return `refund_date` and `applied_to_transaction_id`, and loan voucher/line tables. Payments, receipts, opening payables and returns with an empty `money_account_id` are filled with the main cash account. Journal-line accounts are not changed.
13. `20261223010000_loan_buyer` — `loan_vouchers.buyer_id` နှင့် `loan_lines.buyer_id` ကို nullable အဖြစ် ထည့်သည်။ ရှိပြီးသား ချေးများကို null ထားသည်။ / Adds nullable `loan_vouchers.buyer_id` and `loan_lines.buyer_id`. Existing loans keep null.
14. `20261223020000_loan_seq_return_price` — `loan_vouchers` တွင် `(party_type, loan_date, sequence)` unique ထည့်သည်။ ထပ်နေသော အမှတ်စဉ်ရှိလျှင် migration ရပ်သည်။ အရောင်း/အဝယ်ပြန်အမ်းလိုင်း `unit_price` ကို `DECIMAL(18,6)` သို့ ချဲ့သည်။ ရှိပြီးသား ၂ ဒဿမတန်ဖိုးကို မပြင်ပါ။ / Adds a `(party_type, loan_date, sequence)` unique constraint on `loan_vouchers`; duplicate sequence numbers stop the migration. Widens sale/purchase return-line `unit_price` to `DECIMAL(18,6)` without changing existing 2-decimal values.
15. `20261223030000_payment_money_account_required` — `sale_payments`၊ `purchase_payments`၊ `opening_stock_payments` ၏ `money_account_id` ကို `NOT NULL` လုပ်သည်။ ဗလာကျန်လျှင် ပင်မငွေသားအကောင့်သို့ ဖြည့်သည်။ တင်မီ database backup ယူပါ။ Fail ဖြစ်လျှင် backup မှ ပြန်ထားပါ။ / Makes `money_account_id` `NOT NULL` on `sale_payments`, `purchase_payments`, and `opening_stock_payments`. Remaining empties are filled with the main cash account. Back up the database before deploying. On failure, restore from backup.
16. `20261223040000_applied_return_fk` — `sales_returns.applied_to_transaction_id` ကို `sale_transactions.id` သို့၊ `purchase_returns.applied_to_transaction_id` ကို `purchase_transactions.id` သို့ `ON DELETE RESTRICT` FK အဖြစ် ချိတ်သည်။ Dangling id ရှိလျှင် မူလ `sale_id` / `purchase_id` သို့ ပြင်သည်။ မပြင်နိုင်လျှင် migration ရပ်သည်။ တင်မီ database backup ယူပါ။ Fail ဖြစ်လျှင် backup မှ ပြန်ထားပါ။ / Links `sales_returns.applied_to_transaction_id` to `sale_transactions.id` and `purchase_returns.applied_to_transaction_id` to `purchase_transactions.id` with `ON DELETE RESTRICT` foreign keys. Dangling ids are repaired to the original `sale_id` / `purchase_id`. If repair is impossible, the migration stops. Back up before deploying; on failure, restore from backup.

ငွေကြေးသည် `DECIMAL(18,2)`၊ အရေအတွက်သည် `DECIMAL(18,6)` ဖြစ်သည်။ Floating point သို့ မပြောင်းပါနှင့်။

Money is `DECIMAL(18,2)`; quantities are `DECIMAL(18,6)`. Never convert them to floating point.

## Server စဖွင့်သောအခါ · When the server starts

`server/src/index.ts` သည် စဖွင့်ချိန်မှာ ဂျာနယ်ကို ပြန်မတည်ဆောက်ပါ။ FIFO ကို ပြန်မကစားပါ။ Accounting Sync ကို မခေါ်ပါ။

On startup, `server/src/index.ts` does not rebuild journals, does not replay FIFO, and does not call Accounting Sync.

စဖွင့်ချိန်မှာ `ensureInventoryLocations()` သာ အလုပ်လုပ်သည်။ Seed ဂိုဒေါင်လေးခု (`loc_main` / `MAIN`, `loc_br01` / `BR01`, `loc_wh01` / `WH01`, `loc_wh02` / `WH02`) ကို id ဖြင့် ရှာပြီး မရှိသေးသော ဂိုဒေါင်ကိုသာ ထည့်သည်။ ရှိပြီးသားဂိုဒေါင်ကို မပြင်ပါ။

At startup only `ensureInventoryLocations()` runs. It looks up the four seed locations (`loc_main` / `MAIN`, `loc_br01` / `BR01`, `loc_wh01` / `WH01`, `loc_wh02` / `WH02`) by id and inserts only missing ones. Existing locations are not modified.

စာရင်းဇယား၊ seed ဂိုဒေါင်နှင့် default ငွေသားအကောင့်ကို migration `20261128043100_seed_chart_if_missing` က ထည့်သည်။ Server စဖွင့်ခြင်းက ထိုစာရင်းများကို မဖန်တီးပါ။

The chart of accounts, seed locations, and default cash account are inserted by migration `20261128043100_seed_chart_if_missing`. Server startup does not create them.

`/health` သည် process ရှင်နေကြောင်းနှင့် မှတ်ဉာဏ်ထဲက ready အခြေအနေကို ပြသည်။ `/ready` သည် ဂိုဒေါင်စစ်ချက် ပြီးမှ 200 ပြန်သည်။ ဂျာနယ်ညှိပြီးကြောင်း မပြပါ။

`/health` reports that the process is alive and its in-memory ready state. `/ready` returns 200 only after the location check. Neither indicates that journals have been reconciled.

Login rate limit သည် process တစ်ခုချင်းစီ၏ မှတ်ဉာဏ်ထဲမှာ ရှိသည်။ ဂျာနယ်နံပါတ်ကို PostgreSQL advisory lock ဖြင့် ကာကွယ်ထားသည်။

The login rate limit lives in each process's memory. Journal numbers are protected with a PostgreSQL advisory lock.

## Test database · စမ်းသပ် database

`myat_kaung_test` သည် `npm test` အတွက်သာ ဖြစ်သည်။ `server` ထဲက `npm test` ၏ `pretest` သည် `TEST_DATABASE_URL` ပေါ်မှာသာ `prisma migrate deploy` လုပ်သည်။ Host သည် `localhost` / `127.0.0.1`၊ port `5432`၊ database အမည် `myat_kaung_test` ဖြစ်ရမည်။

`myat_kaung_test` is for `npm test` only. The `pretest` step of `npm test` in `server` runs `prisma migrate deploy` against `TEST_DATABASE_URL` only. The host must be `localhost` / `127.0.0.1`, the port `5432`, and the database name exactly `myat_kaung_test`.

Test က `assignDisposableDatabase()` ခေါ်မှသာ `server/src/lib/prisma.ts` ထဲက receipt column SQL အလုပ်လုပ်သည်။ ဒါသည် test database အတွက်သာဖြစ်ပြီး ပုံမှန် deployment မဟုတ်ပါ။ Production သို့မဟုတ် ဗလာ database တင်ရာမှာ ဒီ runtime SQL ကို မသုံးပါနှင့်။ Receipt ကော်လံများကို migration ခုနစ်ခုမြောက်ကသာ တင်ပါ။

The receipt-column SQL in `server/src/lib/prisma.ts` works only after a test calls `assignDisposableDatabase()`. That is for the test database only, not a normal deployment. Do not use this runtime SQL when deploying to production or an empty database. Receipt columns are created only by the seventh migration.

## အရန်သိမ်းခြင်း · Backup notes

အရန်သိမ်းနည်းအပြည့်အစုံကို root `README.md` မှာ ရေးထားသည်။

Full backup instructions are in the root `README.md`.

- Admin backup သည် `pg_dump` custom format ကို `server/var/backups` ထဲသိမ်းသည်။ ဒီ dump ထဲမှာ ပြေစာဖိုင်မပါပါ။ / An admin backup writes a `pg_dump` custom-format file to `server/var/backups`. Receipt files are not in this dump.
- ပြေစာဖိုင်ကို `server/var/receipts` နှင့် `server/var/receipts-staging` မှာ သိမ်းသည်။ Database နဲ့အတူ သီးခြားကူးရသည်။ / Receipt files live in `server/var/receipts` and `server/var/receipts-staging`. Copy them separately together with the database.
- In-app restore သည် `pg_restore --clean --if-exists` ဖြင့် ရွေးထားသော database ကို အစားထိုးသည်။ ပြေစာဖိုင်ကို ပြန်မတင်ပါ။ သီးခြား disposable database မှာသာ စမ်းပါ။ / In-app restore replaces the selected database with `pg_restore --clean --if-exists`. It does not restore receipt files. Practise only on a separate disposable database.
