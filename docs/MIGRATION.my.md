# ဒေတာဘေ့စ် migration

Schema ကို `server/prisma/schema.prisma` မှာ ထားသည်။ Production database သို့ migration တင်ရန် `server` ဖိုဒါထဲက `npx prisma migrate deploy` ကိုသာ သုံးပါ။ `npm run db:push` (`prisma db push`) ကို production မှာ မသုံးပါနှင့်။ `db push` သည် migration မှတ်တမ်း မကျန်ဘဲ schema ကို တိုက်ရိုက်ညှိပြီး ဒေတာဖျက်နိုင်သော ပြောင်းလဲမှုကို မေးခွန်းမရှိဘဲ လုပ်နိုင်သည်။

Root ဖိုဒါက `npm run db:migrate` သည် `server` ထဲမှာ `prisma migrate deploy` ကို ခေါ်သည်။ အခြေအနေကြည့်ရန် `server` ထဲမှာ `npx prisma migrate status` သို့မဟုတ် root မှာ `npm run db:migrate:status` ကို သုံးပါ။

ဒီလမ်းညွှန်သည် လက်ရှိ migration ဖိုင်များနှင့် server စဖွင့်ပုံကို ဖော်ပြသည်။ လမ်းညွှန်ထဲက စာသားကို ဗလာ database ပေါ်မှာ အလိုအလျောက် စမ်းသပ်ထားသည်ဟု မယူဆပါနှင့်။ စမ်းသပ်ချက်ကို deployment အစီရင်ခံစာမှာ သီးခြားဖော်ပြသည်။

## Migration ဆယ့်ခြောက်ခု

အောက်ပါအစဉ်သည် ဖိုင်အမည်အတိုင်းဖြစ်ပြီး `prisma migrate deploy` တင်သော အစဉ်ဖြစ်သည်။

1. `20251127000000_init` — အသုံးပြုသူ၊ အဝယ်၊ အရောင်း၊ ပစ္စည်း၊ ဂိုဒေါင်၊ စာရင်းဇယားနှင့် ဂျာနယ်ဇယားများကို ဖန်တီးသည်။
2. `20251127130000_fifo_opening_stock` — အဖွင့်ကုန်လက်ကျန်၊ FIFO အလွှာနှင့် FIFO ခွဲဝေချက်ဇယားများကို ထပ်ထည့်သည်။ ရှိပြီးသား အဝယ်၊ အရောင်း၊ ငွေပေး၊ stock လိုင်းများကို မဖျက်ပါ။
3. `20251127140000_min_qty_shop_setting` — `items.min_qty` နှင့် `shop_settings` ဇယားကို ထပ်ထည့်သည်။ ရှိပြီးသားအတန်းကို မပြင်ပါ။ တန်ဖိုးမထားရင် အနည်းဆုံးအောက်ကျသတိပေးချက်နှင့် ရက်ကျော်စာရင်း မပြပါ။
4. `20251127150000_cash_returns_adjustments` — ငွေသား/ဘဏ်၊ အသုံးစရိတ်၊ ပြေစာဇယား၊ ဘဏ်စာရင်းညှိချက်၊ အဖွင့်ပေးရန်နှင့် အရောင်း/အဝယ်ပြန်အမ်းကို ထပ်ထည့်သည်။ ရှိပြီးသား voucher ပမာဏအသစ်များကို သုညဟု သတ်မှတ်သည်။
5. `20261128043000_opening_stock_qty_base` — `opening_stock_lines.qty_base` ကို `DECIMAL(18,6)` အဖြစ် ထပ်ထည့်သည်။ ရှိပြီးသားလိုင်းကို ထိုအချိန်က ယူနစ်ပြောင်းနှုန်းဖြင့် ဖြည့်ပြီးနောက် `NOT NULL` လုပ်သည်။ ဒီကော်လံသည် တင်သည့်အချိန်က အခြေခံအရေအတွက် snapshot ဖြစ်သည်။ နောက်မှ ယူနစ်ပြောင်းနှုန်းပြင်လျှင် ဒီ snapshot ကို ပြန်မရေးပါ။
6. `20261128043100_seed_chart_if_missing` — မရှိသေးသော စာရင်းကုဒ်၊ seed ဂိုဒေါင်လေးခုနှင့် default ငွေသားအကောင့်ကို ထည့်သည်။ ရှိပြီးသားအတန်း၏ အမည်၊ အမျိုးအစား၊ role သို့မဟုတ် လက်ကျန်ကို မပြင်ပါ။
7. `20261201162300_expense_receipt_status_sha256` — `expense_receipts.status` (`TEXT NOT NULL`, default `READY`) နှင့် nullable `sha256` ကို ထပ်ထည့်သည်။ `stored_name` အတွက် unique index နှင့် `status` အတွက် index ထည့်သည်။ `stored_name` ထပ်နေလျှင် migration ရပ်ပြီး ပြေစာအတန်းကို မပြင်ပါ။
8. `20261203120000_user_token_version` — `users.token_version` (`INTEGER NOT NULL`, default `0`) ကို ထပ်ထည့်သည်။ စကားဝှက်ပြောင်းသောအခါ တန်ဖိုးတက်ပြီး အဟောင်း JWT များကို ပိတ်ရန် သုံးသည်။
9. `20261203130000_audit_log_user_set_null` — `audit_logs.user_id` ကို nullable လုပ်ပြီး `ON DELETE SET NULL` သို့ ပြောင်းသည်။ `user_email` snapshot ကော်လံကို ထပ်ထည့်သည်။ အသုံးပြုသူဖျက်လျှင် စာရင်းမှတ်တမ်းမပျက်ပါ။
10. `20261203140000_check_constraints` — အရောင်း/အဝယ်လိုင်း `quantity > 0`၊ `discount_percent` 0..100၊ `unit_price >= 0`၊ ငွေပေး `amount > 0`၊ ဂျာနယ်လိုင်း debit/credit စည်းမျဉ်း CHECK များကို ထည့်သည်။ မကိုက်ညီသော ရှိပြီးသားအတန်းရှိလျှင် migration fail ဖြစ်သည် (ဒေတာမပြင်ပါ)။ တင်မီ `docs/CHECK-PRECHECK.sql` ကို run ပါ။
11. `20261216023306_add_line_book_order` — အရောင်း/အဝယ်လိုင်းတွင် `book_order` ကို ထပ်ထည့်သည်။ ရှိပြီးသားလိုင်းကို မပြင်ပါ။
12. `20261221120000_shop_settings_loans_cash` — ဆိုင်ဆက်တင် `negative_stock_mode` / `default_date_mode` / `default_settlement`၊ အသုံးပြုသူ `last_used_voucher_date`၊ အရောင်းလိုင်း ယာယီကုန်ကျ၊ ပြန်အမ်း `refund_date` နှင့် `applied_to_transaction_id`၊ ချေး voucher/line ဇယားများကို ထည့်သည်။ `money_account_id` ဗလာဖြစ်သော ငွေပေး/ငွေရ/အဖွင့်ပေး/ပြန်အမ်းများကို ပင်မငွေသားအကောင့်သို့ ဖြည့်သည်။ ဂျာနယ်လိုင်း၏ စာရင်းအကောင့်ကို မပြောင်းပါ။
13. `20261223010000_loan_buyer` — `loan_vouchers.buyer_id` နှင့် `loan_lines.buyer_id` ကို nullable အဖြစ် ထည့်သည်။ ရှိပြီးသား ချေးများကို null ထားသည်။
14. `20261223020000_loan_seq_return_price` — `loan_vouchers` တွင် `(party_type, loan_date, sequence)` unique ထည့်သည်။ ထပ်နေသော အမှတ်စဉ်ရှိလျှင် migration ရပ်သည်။ အရောင်း/အဝယ်ပြန်အမ်းလိုင်း `unit_price` ကို `DECIMAL(18,6)` သို့ ချဲ့သည်။ ရှိပြီးသား ၂ ဒဿမတန်ဖိုးကို မပြင်ပါ။
15. `20261223030000_payment_money_account_required` — `sale_payments`၊ `purchase_payments`၊ `opening_stock_payments` ၏ `money_account_id` ကို `NOT NULL` လုပ်သည်။ ဗလာကျန်လျှင် ပင်မငွေသားအကောင့်သို့ ဖြည့်သည်။ တင်မီ database backup ယူပါ။ Fail ဖြစ်လျှင် backup မှ ပြန်ထားပါ။
16. `20261223040000_applied_return_fk` — `sales_returns.applied_to_transaction_id` ကို `sale_transactions.id` သို့၊ `purchase_returns.applied_to_transaction_id` ကို `purchase_transactions.id` သို့ `ON DELETE RESTRICT` FK အဖြစ် ချိတ်သည်။ Dangling id ရှိလျှင် မူလ `sale_id` / `purchase_id` သို့ ပြင်သည်။ မပြင်နိုင်လျှင် migration ရပ်သည်။ တင်မီ database backup ယူပါ။ Fail ဖြစ်လျှင် backup မှ ပြန်ထားပါ။

ငွေကြေးသည် `DECIMAL(18,2)`၊ အရေအတွက်သည် `DECIMAL(18,6)` ဖြစ်သည်။ Floating point သို့ မပြောင်းပါနှင့်။

## Server စဖွင့်သောအခါ

`server/src/index.ts` သည် စဖွင့်ချိန်မှာ ဂျာနယ်ကို ပြန်မတည်ဆောက်ပါ။ FIFO ကို ပြန်မကစားပါ။ Accounting Sync ကို မခေါ်ပါ။

စဖွင့်ချိန်မှာ `ensureInventoryLocations()` သာ အလုပ်လုပ်သည်။ Seed ဂိုဒေါင်လေးခု (`loc_main` / `MAIN`, `loc_br01` / `BR01`, `loc_wh01` / `WH01`, `loc_wh02` / `WH02`) ကို id ဖြင့် ရှာပြီး မရှိသေးသော ဂိုဒေါင်ကိုသာ ထည့်သည်။ ရှိပြီးသားဂိုဒေါင်ကို မပြင်ပါ။

စာရင်းဇယား၊ seed ဂိုဒေါင်နှင့် default ငွေသားအကောင့်ကို migration `20261128043100_seed_chart_if_missing` က ထည့်သည်။ Server စဖွင့်ခြင်းက ထိုစာရင်းများကို မဖန်တီးပါ။

`/health` သည် process ရှင်နေကြောင်းနှင့် မှတ်ဉာဏ်ထဲက ready အခြေအနေကို ပြသည်။ `/ready` သည် ဂိုဒေါင်စစ်ချက် ပြီးမှ 200 ပြန်သည်။ ဂျာနယ်ညှိပြီးကြောင်း မပြပါ။

Login rate limit သည် process တစ်ခုချင်းစီ၏ မှတ်ဉာဏ်ထဲမှာ ရှိသည်။ ဂျာနယ်နံပါတ်ကို PostgreSQL advisory lock ဖြင့် ကာကွယ်ထားသည်။

## Test database

`myat_kaung_test` သည် `npm test` အတွက်သာ ဖြစ်သည်။ `server` ထဲက `npm test` ၏ `pretest` သည် `TEST_DATABASE_URL` ပေါ်မှာသာ `prisma migrate deploy` လုပ်သည်။ Host သည် `localhost` / `127.0.0.1`၊ port `5432`၊ database အမည် `myat_kaung_test` ဖြစ်ရမည်။

Test က `assignDisposableDatabase()` ခေါ်မှသာ `server/src/lib/prisma.ts` ထဲက receipt column SQL အလုပ်လုပ်သည်။ ဒါသည် test database အတွက်သာဖြစ်ပြီး ပုံမှန် deployment မဟုတ်ပါ။ Production သို့မဟုတ် ဗလာ database တင်ရာမှာ ဒီ runtime SQL ကို မသုံးပါနှင့်။ Receipt ကော်လံများကို migration ခုနစ်ခုမြောက်ကသာ တင်ပါ။

## အရန်သိမ်းခြင်း

အရန်သိမ်းနည်းအပြည့်အစုံကို root `README.md` မှာ ရေးထားသည်။

- Admin backup သည် `pg_dump` custom format ကို `server/var/backups` ထဲသိမ်းသည်။ ဒီ dump ထဲမှာ ပြေစာဖိုင်မပါပါ။
- ပြေစာဖိုင်ကို `server/var/receipts` နှင့် `server/var/receipts-staging` မှာ သိမ်းသည်။ Database နဲ့အတူ သီးခြားကူးရသည်။
- In-app restore သည် `pg_restore --clean --if-exists` ဖြင့် ရွေးထားသော database ကို အစားထိုးသည်။ ပြေစာဖိုင်ကို ပြန်မတင်ပါ။ သီးခြား disposable database မှာသာ စမ်းပါ။
