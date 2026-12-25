# API Reference · API အကိုးအကား

ဤစာရွက်သည် `server/src/routes/` ရှိ Express router များမှ တိုက်ရိုက်ထုတ်ယူထားသော endpoint စာရင်း ဖြစ်ပါသည်။ အခြေခံ URL မှာ `/api` ဖြစ်ပါသည်။ Endpoint အများစုသည် login ဝင်ပြီးသား အသုံးပြုသူ လိုအပ်ပါသည်။

This page lists the endpoints of the Express routers in `server/src/routes/`. The base URL is `/api`. Most endpoints require a logged-in user.

## အထောက်အထား · Auth

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/auth/setup` | အသုံးပြုသူ မရှိသေးပါက `{ "needsSetup": true }` ကို ပြန်ပေးပါသည်။ / Returns `{ "needsSetup": true }` when no user exists yet. |
| `POST /api/auth/register` | JSON `{ "email", "password", "name"? }` — အသုံးပြုသူဇယား ဗလာဖြစ်စဉ်တွင်သာ ပထမဆုံး `ADMIN` ကို ဖန်တီးပေးပါသည်။ Password သည် ၈–၂၀၀ လုံး ရှိရမည်ဖြစ်ပြီး email နှင့် မတူရပါ။ / Creates the first `ADMIN` only while the user table is empty. Password must be 8–200 characters and different from the email. |
| `POST /api/auth/login` | Login ဝင်ပြီး JWT ရယူရန်။ / Log in and receive a JWT. |
| `GET /api/auth/me` | လက်ရှိ အသုံးပြုသူအချက်အလက် (auth လိုအပ်သည်)။ / Current user (auth required). |

## အသုံးပြုသူများ · Users (Admin)

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/users` | အသုံးပြုသူစာရင်း။ / List users. |
| `POST /api/users` | အသုံးပြုသူ အသစ်ဖန်တီးရန်။ / Create a user. |
| `PATCH /api/users/:id` | Role / ခွင့်ပြုချက်များ ပြင်ဆင်ရန်။ / Update role / permissions. |

## Master ဒေတာ · Masters

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/suppliers`, `GET /api/suppliers/:id` | ဖြန့်ဖြူးသူ စာရင်းနှင့် အသေးစိတ်။ / Supplier list and detail. |
| `POST /api/suppliers/ensure`, `POST /api/suppliers/import` | မရှိသေးသော ဖြန့်ဖြူးသူ ဖန်တီးခြင်း / import လုပ်ခြင်း။ / Create-if-missing / import suppliers. |
| `POST /api/suppliers`, `PATCH /api/suppliers/:id`, `DELETE /api/suppliers/:id` | ဖြန့်ဖြူးသူ ဖန်တီး/ပြင်/ဖျက်။ / Create/update/delete a supplier. |
| `GET /api/customers`, `GET /api/customers/:id` | ဝယ်သူ စာရင်းနှင့် အသေးစိတ်။ / Customer list and detail. |
| `POST /api/customers/ensure`, `POST /api/customers/import` | မရှိသေးသော ဝယ်သူ ဖန်တီးခြင်း / import လုပ်ခြင်း။ / Create-if-missing / import customers. |
| `POST /api/customers`, `PATCH /api/customers/:id`, `DELETE /api/customers/:id` | ဝယ်သူ ဖန်တီး/ပြင်/ဖျက်။ / Create/update/delete a customer. |
| `GET /api/buyers` | ရောင်းပေးသူ/ဝယ်ပေးသူ စာရင်း။ / List buyers (agents). |
| `POST /api/buyers/me`, `POST /api/buyers`, `POST /api/buyers/:id/password`, `PATCH /api/buyers/:id`, `DELETE /api/buyers/:id` | ရောင်းပေးသူ/ဝယ်ပေးသူ စီမံခန့်ခွဲခြင်း။ / Manage buyers. |
| `GET /api/items` | ပစ္စည်းစာရင်း။ / List items. |
| `POST /api/items`, `POST /api/items/import` | ပစ္စည်း ဖန်တီး / import လုပ်ခြင်း။ / Create / import items. |
| `GET /api/items/:id/history` | ပစ္စည်းတစ်ခု၏ သမိုင်း။ / History of one item. |
| `PATCH /api/items/:id`, `PATCH /api/items/:itemId/units/:unitId`, `PUT /api/items/:id/units`, `DELETE /api/items/:id` | ပစ္စည်း/ယူနစ် ပြင်ဆင်ခြင်းနှင့် ဖျက်ခြင်း။ / Update item/units and delete. |

## အဝယ် · Purchases

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/purchases/transactions`, `GET /api/purchases/transactions/:id` | အဝယ်စာရင်းနှင့် အသေးစိတ်။ / Purchase list and detail. |
| `GET /api/purchases/transactions/:id/session` | ဘောက်ချာ session အချက်အလက်။ / Voucher session data. |
| `PUT /api/purchases/book-order` | စာအုပ်အစဉ် (`book_order`) ကို အပ်ဒိတ်လုပ်ခြင်း။ / Update book order. |
| `GET /api/purchases/lines/present`, `GET /api/purchases/last-line`, `GET /api/purchases/price-history` | လက်ရှိလိုင်း / နောက်ဆုံးလိုင်း / စျေးနှုန်းသမိုင်း။ / Present lines / last line / price history. |
| `PATCH /api/purchases/transactions/:id` | အဝယ်ဘောက်ချာ ပြင်ဆင်ခြင်း။ / Update a purchase voucher. |
| `POST /api/purchases/transactions/split` | ဘောက်ချာ ခွဲခြင်း။ / Split a voucher. |
| `POST /api/purchases/company-invoice-t3` | ကုမ္ပဏီအဝယ်ဘောက်ချာ (T3) ဖန်တီးခြင်း။ / Create a company purchase invoice (T3). |
| `GET /api/purchases/payments`, `POST /api/purchases/transactions/:id/payments`, `DELETE /api/purchases/payments/:id` | ငွေပေးချေမှုများ။ / Payments. |
| `DELETE /api/purchases/transactions/:id` | အဝယ်ဘောက်ချာ ဖျက်ခြင်း။ / Delete a purchase voucher. |
| `POST /api/purchases/lines`, `PATCH /api/purchases/lines/:id`, `DELETE /api/purchases/lines/:id` | အဝယ်လိုင်းများ ဖန်တီး/ပြင်/ဖျက်။ / Create/update/delete purchase lines. |

## အရောင်း · Sales

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `PUT /api/sales/book-order` | စာအုပ်အစဉ် (`book_order`) ကို အပ်ဒိတ်လုပ်ခြင်း။ / Update book order. |
| `GET /api/sales/transactions`, `GET /api/sales/transactions/:id` | အရောင်းစာရင်းနှင့် အသေးစိတ်။ / Sale list and detail. |
| `GET /api/sales/lines/present`, `GET /api/sales/transactions/:id/session`, `GET /api/sales/last-line`, `GET /api/sales/price-history` | လက်ရှိလိုင်း / session / နောက်ဆုံးလိုင်း / စျေးနှုန်းသမိုင်း။ / Present lines / session / last line / price history. |
| `PATCH /api/sales/transactions/:id` | အရောင်းဘောက်ချာ ပြင်ဆင်ခြင်း။ / Update a sale voucher. |
| `POST /api/sales/transactions/split` | ဘောက်ချာ ခွဲခြင်း။ / Split a voucher. |
| `POST /api/sales/lines`, `PATCH /api/sales/lines/:id`, `DELETE /api/sales/lines/:id` | အရောင်းလိုင်းများ ဖန်တီး/ပြင်/ဖျက်။ / Create/update/delete sale lines. |
| `DELETE /api/sales/transactions/:id` | အရောင်းဘောက်ချာ ဖျက်ခြင်း။ / Delete a sale voucher. |
| `GET /api/sales/payments`, `POST /api/sales/transactions/:id/payments`, `DELETE /api/sales/payments/:id` | ငွေလက်ခံမှုများ။ / Receipts. |
| `POST /api/sales/customer-invoice-t1` | ဖောက်သည်အရောင်းဘောက်ချာ (T1) ဖန်တီးခြင်း။ / Create a customer sale invoice (T1). |

## လက်ကျန်နှင့် ဂိုဒေါင် · Stock and inventory

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/stock/balances`, `GET /api/stock/ledger` | လက်ကျန်နှင့် လက်ကျန်စာအုပ်။ / Balances and stock ledger. |
| `GET /api/stock/adjustments`, `POST /api/stock/adjustments` | ပြင်ဆင်ချက်စာရင်းနှင့် မှတ်တမ်းတင်ခြင်း။ / List and record adjustments. |
| `GET /api/stock/last-cost` | နောက်ဆုံးကုန်ကျစရိတ်။ / Last cost. |
| `GET /api/stock/ledger-check`, `POST /api/stock/rebuild-ledger` | Admin သာ — လက်ကျန်စာအုပ် စစ်ဆေးခြင်းနှင့် ပြန်တည်ဆောက်ခြင်း။ / Admin only — check and rebuild the stock ledger. |
| `GET /api/opening-stock/meta`, `GET /api/opening-stock`, `POST /api/opening-stock`, `PATCH /api/opening-stock/:id`, `DELETE /api/opening-stock/:id`, `POST /api/opening-stock/:id/payments` | အဖွင့်ကုန်လက်ကျန် စီမံခန့်ခွဲခြင်း။ / Manage opening stock. |
| `GET /api/inventory/locations`, `POST /api/inventory/locations`, `PATCH /api/inventory/locations/:id`, `DELETE /api/inventory/locations/:id` | ဂိုဒေါင်များ စီမံခန့်ခွဲခြင်း။ / Manage warehouses. |
| `GET /api/inventory/overview` | ဂိုဒေါင် အကျဉ်းချုပ်။ / Warehouse overview. |
| `GET /api/inventory/transfers`, `POST /api/inventory/transfers`, `DELETE /api/inventory/transfers/:id` | ဂိုဒေါင်အကြား ရွှေ့ပြောင်းမှုများ။ / Inter-warehouse transfers. |

## ပြန်အမ်း · Returns

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/returns/sales/apply-vouchers`, `GET /api/returns/sales`, `POST /api/returns/sales`, `DELETE /api/returns/sales/:id` | အရောင်းပြန်အမ်းများ (sales module လိုအပ်သည်)။ / Sales returns (sales module required). |
| `GET /api/returns/purchases/apply-vouchers`, `GET /api/returns/purchases`, `POST /api/returns/purchases`, `DELETE /api/returns/purchases/:id` | အဝယ်ပြန်အမ်းများ (purchases module လိုအပ်သည်)။ / Purchase returns (purchases module required). |

## ငွေ၊ အသုံးစရိတ်နှင့် ချေး · Cash, expenses and loans

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/cash/money-accounts`, `POST /api/cash/money-accounts`, `PATCH /api/cash/money-accounts/:id`, `DELETE /api/cash/money-accounts/:id` | ငွေသားနှင့် ဘဏ်အကောင့်များ (Admin)။ / Cash and bank accounts (Admin). |
| `GET /api/cash/expenses`, `POST /api/cash/expenses`, `DELETE /api/cash/expenses/:id` | အသုံးစရိတ်များ (Admin)။ / Expenses (Admin). |
| `GET /api/cash/expenses/:id/receipts/:receiptId` | အသုံးစရိတ် ပြေစာဖိုင် ရယူရန်။ / Download an expense receipt file. |
| `GET /api/cash/receipt-recovery`, `POST /api/cash/receipt-recovery/:id` | ပျက်သွားသော ပြေစာများ ပြန်လည်ရယူခြင်း။ / Recover orphaned receipts. |
| `GET /api/cash/reconciliations/:id`, `POST /api/cash/reconciliations`, `POST /api/cash/reconciliations/:id/match` | ဘဏ်ကိုက်ညှိချက်များ (Admin)။ / Bank reconciliations (Admin). |
| `GET /api/loans/report`, `GET /api/loans`, `POST /api/loans`, `PATCH /api/loans/lines/:id`, `POST /api/loans/lines/:id/convert`, `POST /api/loans/lines/:id/return`, `DELETE /api/loans/:id` | ချေးပစ္စည်း စီမံခန့်ခွဲခြင်း၊ ဘောက်ချာအဖြစ်ပြောင်းခြင်းနှင့် ပြန်အမ်းခြင်း။ / Manage loans, convert to voucher, and record returns. |

## စာရင်းကိုင် · Accounting (Admin)

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/accounting/accounts`, `POST /api/accounting/accounts`, `PATCH /api/accounting/accounts/:id`, `DELETE /api/accounting/accounts/:id` | စာရင်းအကောင့် ဇယား။ / Chart of accounts. |
| `POST /api/accounting/sync/preview`, `POST /api/accounting/sync` | ဂျာနယ် sync အကြိုကြည့်ခြင်းနှင့် အမှန်တကယ် sync လုပ်ခြင်း။ / Preview and run journal sync. |
| `GET /api/accounting/journal`, `GET /api/accounting/journal/:id`, `POST /api/accounting/journal`, `PATCH /api/accounting/journal/:id`, `DELETE /api/accounting/journal/:id` | ဂျာနယ်မှတ်တမ်းများ။ / Journal entries. |
| `GET /api/accounting/ledger`, `GET /api/accounting/trial-balance`, `GET /api/accounting/profit-loss`, `GET /api/accounting/balance-sheet` | လက်ကျန်စာအုပ်၊ စမ်းသပ်လက်ကျန်၊ အမြတ်အရှုံး၊ လက်ကျန်ရှင်းတမ်း။ / Ledger, trial balance, profit & loss, balance sheet. |

## အစီရင်ခံစာ၊ ဆက်တင်နှင့် အခြားအရာများ · Reports, settings and misc

| Method & path | လုပ်ဆောင်ချက် · Action |
| --- | --- |
| `GET /api/reports/summary` | အရောင်းအဝယ် အကျဉ်းချုပ်။ / Sales/purchase summary. |
| `GET /api/reports/purchases.csv`, `GET /api/reports/sales.csv`, `GET /api/reports/ledger.csv`, `GET /api/reports/adjustments.csv`, `GET /api/reports/inventory-value.csv` | CSV ထုတ်ယူမှုများ။ / CSV exports. |
| `GET /api/reports/item-profit` | ပစ္စည်းအလိုက် အမြတ်။ / Profit by item. |
| `GET /api/shop-settings` | ဆိုင်ဆက်တင်နှင့် အကြံပြုရက်စွဲ။ / Shop settings and suggested date. |
| `PATCH /api/shop-settings` | Admin သာ — ဆိုင်ဆက်တင် ပြင်ဆင်ရန်။ / Admin only — update shop settings. |
| `GET /api/print-layout` | ဘောက်ချာပုံစံ ရယူရန်။ / Get voucher print layout. |
| `PUT /api/print-layout` | Admin သာ — ဘောက်ချာပုံစံ သိမ်းရန်။ / Admin only — save voucher print layout. |
| `GET /api/audit` | Audit မှတ်တမ်း (Admin)။ / Audit log (Admin). |
| `GET /api/home` | ဒီနေ့ ပင်မစာမျက်နှာ အချက်အလက်။ / Today home-page data. |
| `GET /api/backup/status`, `GET /api/backup`, `POST /api/backup`, `POST /api/backup/restore` | Backup အခြေအနေနှင့် backup/restore လုပ်ဆောင်ချက်များ။ / Backup status and backup/restore actions. |
| `GET /health`, `GET /ready` | Process ကျန်းမာရေး စစ်ဆေးမှု (`/api` အောက်တွင် မဟုတ်ပါ)။ / Health checks (not under `/api`). |

ခွင့်ပြုချက် အသေးစိတ်ကို [အသုံးပြုသူ လမ်းညွှန်](USER-GUIDE.md) တွင် ကြည့်ပါ။ Backup/restore သတိထားချက်များကို root [README](../README.md) တွင် ကြည့်ပါ။

See the [User guide](USER-GUIDE.md) for permission details and the root [README](../README.md) for backup/restore warnings.
