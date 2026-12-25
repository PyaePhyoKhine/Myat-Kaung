# အသုံးပြုသူ လမ်းညွှန် · User guide

ဤလမ်းညွှန်သည် မြတ်ကောင်း (Myat-Kaung) ကို နေ့စဉ်သုံးသော အသုံးပြုသူများအတွက် ဖြစ်ပါသည်။ တပ်ဆင်ခြင်းနှင့် server စတင်ခြင်းကို [စတင်အသုံးပြုနည်း](GETTING-STARTED.my.md) တွင် ကြည့်ပါ။ Production တင်ခြင်းနှင့် backup/restore အသေးစိတ်ကို root [README](../README.md) တွင် ကြည့်ပါ။

This guide is for people who use Myat-Kaung day to day. For installation and starting the server, see [Getting started](GETTING-STARTED.my.md). For production deployment and backup/restore details, see the root [README](../README.md).

## မီနူး အပိုင်းများ · Menu sections

အပေါ်ဘားရှိ tab များမှာ **ဒီနေ့၊ အရောင်း၊ အဝယ်၊ ငွေ၊ ပစ္စည်း၊ အစီရင်ခံစာ၊ စနစ်** တို့ဖြစ်ပါသည်။ Tab တစ်ခုကို နှိပ်ပါက ထို tab အောက်ရှိ လုပ်ဆောင်ချက်များကို အောက်တွင် ပြပါသည်။ Tab များနှင့် လုပ်ဆောင်ချက်များသည် သင်၏ role နှင့် ခွင့်ပြုချက်အလိုက် ကွဲပြားနိုင်ပါသည်။

The top bar tabs are **Today, Sales, Purchases, Money, Items, Reports, System**. Selecting a tab shows its commands below. Tabs and commands depend on your role and permissions.

| Tab | လုပ်ဆောင်ချက်များ · Commands |
| --- | --- |
| ဒီနေ့ · Today | ပင်မစာမျက်နှာ · Home page |
| အရောင်း · Sales | အရောင်းသွင်း, ပြန်အမ်း, အရောင်းစာရင်း, ဝယ်သူ, ရရန်, ဘောက်ချာပုံစံ (Admin) |
| အဝယ် · Purchases | အဝယ်သွင်း, ပြန်အမ်း, အဝယ်စာရင်း, ဖြန့်ဖြူးသူ, ပေးရန် |
| ငွေ · Money | ရရန်, ပေးရန်, ငွေလက်ခံမှတ်တမ်း, ငွေပေးမှတ်တမ်း, ငွေသား/ဘဏ် (Admin), အသုံးစရိတ် (Admin), ဘဏ်ကိုက်ညှိ (Admin) |
| ပစ္စည်း · Items | ပစ္စည်းစာရင်း, ဂိုဒေါင်, ပစ္စည်းလက်ကျန်စာရင်း, အဖွင့်ကုန်လက်ကျန် |
| အစီရင်ခံစာ · Reports | အရောင်းအဝယ် အစီရင်ခံစာ, စာရင်းကိုင် (Admin) |
| စနစ် · System | အသုံးပြုသူခွင့် (Admin), ဆိုင်ဆက်တင် (Admin), မှတ်တမ်းပြန်ကြည့်ခြင်း (Admin), အရန်သိမ်း (Admin) |

## ဒီနေ့ · Today

`/` ပင်မစာမျက်နှာတွင် ယနေ့၏ အကျဉ်းချုပ်ကို ပြပါသည်။ နေ့စဉ် အလုပ်မစမီ ဤနေရာကို အရင်ကြည့်ပါ။

The home page at `/` shows today's summary. Check it first each day before starting work.

## အရောင်း · Sales

1. **အရောင်းသွင်း** — ဝယ်သူကို ရွေးပါ၊ ပစ္စည်းလိုင်းများကို ထည့်ပါ၊ လျှော့စျေးနှင့် ငွေပေးချေမှု ပုံစံကို သတ်မှတ်ပါ။ အရောင်းဘောက်ချာကို သိမ်းပါ။ / **Sales entry** — choose the customer, add item lines, set discounts and the settlement type, then save the sale voucher.
2. **အရောင်းစာရင်း** — သိမ်းထားသော အရောင်းများကို ကြည့်ပါ၊ တစ်ခုချင်းစီကို ဖွင့်ပြီး ပြင်ဆင်/စစ်ဆေးပါ။ / **Sales list** — browse saved sales and open each one to review or edit it.
3. **ပြန်အမ်း** — ရောင်းပြီးသား ပစ္စည်းကို ပြန်လက်ခံသည့်အခါ ပြန်အမ်းမှတ်တမ်းတင်ပါ။ / **Returns** — record a return when goods are received back.
4. **ရရန်** — ငွေမရသေးသော ဝယ်သူများကို ကြည့်ပြီး ငွေလက်ခံခြင်းကို မှတ်တမ်းတင်ပါ။ / **Receivable** — see customers who still owe money and record receipts against them.
5. **ဘောက်ချာပုံစံ (Admin)** — ရိုက်နှိပ်သော ဘောက်ချာပုံစံကို ပြင်ဆင်ပါသည်။ / **Voucher print layout (Admin)** — adjust the printed voucher layout.

## အဝယ် · Purchases

1. **အဝယ်သွင်း** — ဖြန့်ဖြူးသူကို ရွေးပါ၊ ပစ္စည်းလိုင်းများကို ထည့်ပါ၊ အဝယ်ဘောက်ချာကို သိမ်းပါ။ / **Purchase entry** — choose the supplier, add item lines, then save the purchase voucher.
2. **အဝယ်စာရင်း** — သိမ်းထားသော အဝယ်များကို ကြည့်ပါ၊ တစ်ခုချင်းစီကို ဖွင့်ပြီး ပြင်ဆင်/စစ်ဆေးပါ။ / **Purchase list** — browse saved purchases and open each one to review or edit it.
3. **ပြန်အမ်း** — ဝယ်ထားသော ပစ္စည်းကို ပြန်ပို့သည့်အခါ ပြန်အမ်းမှတ်တမ်းတင်ပါ။ / **Returns** — record a return when goods are sent back to the supplier.
4. **ပေးရန်** — ငွေမပေးရသေးသော ဖြန့်ဖြူးသူများကို ကြည့်ပြီး ငွေပေးချေခြင်းကို မှတ်တမ်းတင်ပါ။ / **Payable** — see suppliers who are still owed money and record payments against them.

## ငွေ · Money

- **ရရန် / ပေးရန်** — ကျန်ငွေရှိသော ဝယ်သူ/ဖြန့်ဖြူးသူ စာရင်းနှင့် ငွေအပေးအယူ မှတ်တမ်းတင်ခြင်း။ / **Receivable / payable** — outstanding balances and recording receipts/payments.
- **ငွေလက်ခံမှတ်တမ်း / ငွေပေးမှတ်တမ်း** — မကြာသေးမီက လက်ခံရရှိသော/ပေးချေထားသော ငွေစာရင်း။ / **Payment received / paid log** — recent money in/out.
- **ငွေသား/ဘဏ် (Admin)** — ငွေသားနှင့် ဘဏ်အကောင့်များကို စီမံပါ။ / **Cash/bank (Admin)** — manage cash and bank accounts.
- **အသုံးစရိတ် (Admin)** — ဆိုင်အသုံးစရိတ်ကို မှတ်တမ်းတင်ပါ။ ပြေစာဖိုင်များ ချိတ်ဆက်နိုင်ပါသည်။ / **Expenses (Admin)** — record shop expenses; receipt files can be attached.
- **ဘဏ်ကိုက်ညှိ (Admin)** — ဘဏ်စာရင်းနှင့် ကိုက်ညှိပါ။ / **Bank reconciliation (Admin)** — reconcile with the bank statement.

## ပစ္စည်း · Items

- **ပစ္စည်းစာရင်း** — ပစ္စည်းအသစ် ထည့်ခြင်း၊ ယူနစ်နှင့် ပြောင်းနှုန်းများ သတ်မှတ်ခြင်း၊ အနည်းဆုံးလက်ကျန် (`min_qty`) သတ်မှတ်ခြင်း။ / **Item list** — add items, define units and conversions, and set the minimum quantity (`min_qty`).
- **ဂိုဒေါင်** — ဂိုဒေါင်များကို စီမံပြီး ဂိုဒေါင်အချင်းချင်း ပစ္စည်းရွှေ့ပြောင်းပါ။ / **Warehouses** — manage warehouses and transfer stock between them.
- **ပစ္စည်းလက်ကျန်စာရင်း** — လက်ရှိ လက်ကျန်ကို ဂိုဒေါင်အလိုက် ကြည့်ပါ။ / **Stock balances** — current stock by warehouse.
- **အဖွင့်ကုန်လက်ကျန်** — စနစ်စသုံးသည့်အခါ ရှိပြီးသား လက်ကျန်ပစ္စည်းများကို ထည့်သွင်းပါ။ / **Opening stock** — enter stock on hand when you start using the system.

## အစီရင်ခံစာ · Reports

- **အရောင်းအဝယ် အစီရင်ခံစာ** — အကျဉ်းချုပ်နှင့် CSV ထုတ်ယူခြင်း (အဝယ်၊ အရောင်း၊ ဂျာနယ်၊ ပြင်ဆင်ချက်နှင့် လက်ကျန်တန်ဖိုး)။ / **Sales/purchase reports** — summary and CSV exports (purchases, sales, journal, adjustments, inventory value).
- **စာရင်းကိုင် (Admin)** — စာရင်းအကောင့်များ၊ ဂျာနယ်၊ လက်ကျန်စာအုပ်၊ စမ်းသပ်လက်ကျန်၊ အမြတ်အရှုံး၊ လက်ကျန်ရှင်းတမ်း။ / **Accounting (Admin)** — chart of accounts, journal, ledger, trial balance, profit & loss, balance sheet.

## စနစ် · System (Admin)

- **အသုံးပြုသူခွင့်** — အသုံးပြုသူ ဖန်တီးခြင်း၊ role နှင့် module ခွင့်ပြုချက်များ သတ်မှတ်ခြင်း။ / **Users & permissions** — create users and set roles and module permissions.
- **ဆိုင်ဆက်တင်** — ဆိုင်သတ်မှတ်ချက်များ (အောက်တွင် ကြည့်ပါ)။ / **Shop settings** — shop-wide settings (see below).
- **မှတ်တမ်းပြန်ကြည့်ခြင်း** — အသုံးပြုသူလုပ်ဆောင်ချက်များ၏ audit မှတ်တမ်း။ / **Audit log** — record of user actions.
- **အရန်သိမ်း** — database backup ယူခြင်းနှင့် restore လုပ်ခြင်း။ Restore မလုပ်မီ သတိထားပါ — ရွေးထားသော database ကို အစားထိုးနိုင်ပါသည်။ / **Backup** — create and restore database backups. Be careful with restore — it can replace the selected database.

## ဆိုင်ဆက်တင် · Shop settings

Admin သည် **စနစ် > ဆိုင်ဆက်တင်** မှ ပြောင်းနိုင်ပါသည်။ / An admin can change these under **System > Shop settings**.

| ဆက်တင် · Setting | တန်ဖိုးများ · Values | အဓိပ္ပာယ် · Meaning |
| --- | --- | --- |
| ရက်ကျော် သတ်မှတ်ချက် · Overdue after days | ရက် · days (`1`–`3650`) သို့မဟုတ် မသတ်မှတ်ပါ · or unset | ဤရက်ထက် ကျော်သော ကျန်ငွေကို ရက်ကျော်အဖြစ် ပြပါသည်။ မသတ်မှတ်ထားပါက ရက်ကျော်အစီရင်ခံစာ မပြပါ။ / Balances older than this are shown as overdue. When unset, no overdue report is shown. |
| အသုံးစရိတ် ပြေစာ လိုအပ်ချက် · Require expense receipt | ဖွင့်/ပိတ် · on/off | ဖွင့်ထားပါက အသုံးစရိတ်တိုင်းတွင် ပြေစာ လိုအပ်ပါသည်။ / When on, every expense needs a receipt. |
| လက်ကျန် အနုတ်ပြနိုင်မှု · Negative stock mode | `BLOCK`, `WARN`, `ALLOW` | လက်ကျန်ကို အနုတ်ဖြစ်အောင် ရောင်းခွင့်ပြုခြင်း ပုံစံ။ / Whether a sale may drive stock below zero. |
| မူလ ရက်စွဲ ပုံစံ · Default date mode | `LAST_USED`, `TODAY` | ဘောက်ချာအသစ်အတွက် မူလရက်စွဲကို ဘယ်လိုရွေးမလဲ။ / How the default date for a new voucher is chosen. |
| မူလ ငွေချေပုံစံ · Default settlement | `FULL_CREDIT`, `CASH_DOWN`, `PARTIAL_PAY`, `CASH_DOWN_PCT` | ဘောက်ချာအသစ်အတွက် မူလ ငွေချေပုံစံ။ / Default settlement type for a new voucher. |

## အသုံးပြုသူ role နှင့် ခွင့်ပြုချက်များ · Roles and permissions

| Role | အဓိပ္ပာယ် · Meaning |
| --- | --- |
| `ADMIN` | စနစ်တစ်ခုလုံးကို စီမံနိုင်သည် — အသုံးပြုသူများ၊ ဆိုင်ဆက်တင်၊ စာရင်းကိုင်၊ ငွေသား/ဘဏ်၊ backup နှင့် audit အပါအဝင်။ / Full control — users, shop settings, accounting, cash/bank, backup and audit included. |
| `ENTRY` | Admin မဟုတ်သော ပုံမှန်အသုံးပြုသူ။ Module တစ်ခုချင်းစီအတွက် ခွင့်ပြုချက်ကို Admin က သတ်မှတ်ပေးနိုင်သည် (`none` / `view` / `edit`)။ / Regular non-admin user. An admin sets per-module access (`none` / `view` / `edit`). |
| `READ_ONLY` | ဖတ်ရှုသာအသုံးပြုသူ — ဘာကိုမှ မပြင်နိုင်ပါ။ / Read-only user — cannot change anything. |

Module များမှာ `buyers` (ရောင်းပေးသူ/ဝယ်ပေးသူ)၊ `items` (ကုန်ပစ္စည်း)၊ `suppliers` (ဖြန့်ဖြူးသူ)၊ `customers` (ဝယ်သူ/ဖောက်သည်)၊ `purchases` (အဝယ်)၊ `sales` (အရောင်း)၊ `inventory` (ဂိုဒေါင်)၊ `stock` (ပစ္စည်းလက်ကျန်) နှင့် `reports` (အစီရင်ခံစာ) တို့ဖြစ်ပါသည်။ အရောင်းနှင့် အဝယ်အတွက် အတန်းအလိုက် ခွင့်ပြုချက် (`all` / `own`) ကိုလည်း သတ်မှတ်နိုင်ပါသည်။

The modules are `buyers`, `items`, `suppliers`, `customers`, `purchases`, `sales`, `inventory`, `stock` and `reports`. Sales and purchases also support a row scope (`all` / `own`).

## ပထမဆုံး Admin · First administrator

အသုံးပြုသူ မရှိသေးသော database အသစ်တွင် ပထမဆုံးအသုံးပြုသူကို မှတ်ပုံတင်ခြင်းဖြင့် ဖန်တီးနိုင်ပြီး ထိုအသုံးပြုသူသည် `ADMIN` ဖြစ်လာပါသည်။ အသုံးပြုသူ ရှိပြီးသား ဖြစ်ပါက အများသုံး မှတ်ပုံတင်ခြင်းကို ပိတ်ထားပါသည် — Admin က **အသုံးပြုသူခွင့်** မှ အသုံးပြုသူ အသစ်များကို ဖန်တီးရပါမည်။

On a fresh database with no users, the first user registers through the login page and becomes `ADMIN`. Once a user exists, public registration is closed — an admin creates further users under **Users & permissions**.

> **သတိပေးချက် · Notice:** ဤ project ကို AI assistant များဖြင့် “vibe coding” ပုံစံဖြင့် ရေးသားထားသောကြောင့် လုပ်ဆောင်ချက်၊ စာရင်းနှင့် လုံခြုံရေးတွင် မတွေ့ရှိသေးသော အမှားများ ရှိနိုင်ပါသည်။ တကယ့်ဆိုင်စာရင်းများနှင့် မသုံးမီ ကိုယ်တိုင် စမ်းသပ်စစ်ဆေးပြီး backup ယူထားပါ၊ အရေးကြီးသော ဂဏန်းများကို သီးခြား အတည်ပြုပါ။ အပြည့်အစုံကို [AI-assisted development သတိပေးချက်](AI-DISCLAIMER.md) တွင် ကြည့်ပါ။ / This project was written with AI assistants in a “vibe coding” style and may contain undiscovered defects in behaviour, accounting, or security. Before using it with real shop records, test and review it yourself, take a backup, and verify important figures independently. See the full [AI-assisted development notice](AI-DISCLAIMER.md).
