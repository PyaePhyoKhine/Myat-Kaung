# နေ့စဉ် လုပ်ငန်းစဉ် လမ်းညွှန် · Daily workflow guide

ဤလမ်းညွှန်သည် ဆိုင်တစ်ဆိုင်၏ ပုံမှန်တစ်နေ့တာကို အစဉ်အတိုင်း ဖော်ပြပါသည်။ စာမျက်နှာတစ်ခုချင်းစီ၏ အသေးစိတ်ကို [အသုံးပြုသူ လမ်းညွှန်](USER-GUIDE.md) တွင် ကြည့်ပါ။

This guide follows a normal day at a shop, step by step. For details of each page, see the [User guide](USER-GUIDE.md).

## မနက်ပိုင်း စစ်ဆေးမှု · Morning checks

1. **ဒီနေ့** စာမျက်နှာကို ကြည့်ပါ — ယနေ့ အရောင်း/အဝယ် အကျဉ်းချုပ်ကို စစ်ပါ။ / Open **Today** and check today's sales/purchase summary.
2. အောက်ဘားတွင် အဝါရောင် backup သတိပေးချက် ပေါ်နေပါက ယနေ့ backup မယူရသေးကြောင်း ဖြစ်သည် — **အရန်သိမ်း** ကို သွားပြီး backup ယူပါ (သို့မဟုတ် ယနေ့အတွက်ပိတ်ပါ)။ / If the yellow backup reminder shows in the status bar, today's backup has not been taken yet — go to **Backup** and take one (or dismiss it for today).
3. **ရရန်** နှင့် **ပေးရန်** ကို ကြည့်ပါ — ရက်ကျော်နေသော ကျန်ငွေများ ရှိမရှိ စစ်ပါ။ / Check **Receivable** and **Payable** for overdue balances.

## ပစ္စည်းနှင့် လက်ကျန် ပြင်ဆင်ခြင်း · Items and stock setup

စနစ်ကို ပထမဆုံးသုံးသောနေ့တွင်သာ လုပ်ရသော အဆင့်များ ဖြစ်ပါသည်။ / These steps are only needed on the first day of use.

1. **ပစ္စည်းစာရင်း** — ပစ္စည်းအားလုံးကို ထည့်ပါ။ ပစ္စည်းတစ်ခုစီအတွက် အခြေခံယူနစ်၊ အခြားယူနစ်များနှင့် ပြောင်းနှုန်းများကို သတ်မှတ်ပါ။ လိုအပ်ပါက အနည်းဆုံးလက်ကျန် (`min_qty`) ကို သတ်မှတ်ပါ။ / **Item list** — add every item. For each item set the base unit, any other units and their conversions, and a minimum quantity (`min_qty`) if needed.
2. **ဂိုဒေါင်** — ဂိုဒေါင်များကို စစ်ဆေးပါ (seed ဂိုဒေါင်လေးခုကို migration က ဖန်တီးပြီးသားဖြစ်ပါသည်)။ လိုအပ်သော ဂိုဒေါင်အသစ်များ ထည့်ပါ။ / **Warehouses** — check the warehouses (the four seed locations are created by migration). Add any you still need.
3. **အဖွင့်ကုန်လက်ကျန်** — လက်ရှိ လက်ကျန်ပစ္စည်းများကို ဂိုဒေါင်အလိုက် ထည့်သွင်းပါ။ / **Opening stock** — enter the stock currently on hand, warehouse by warehouse.
4. **ဝယ်သူ / ဖြန့်ဖြူးသူ** — အဓိက ဝယ်သူနှင့် ဖြန့်ဖြူးသူများကို ထည့်ပါ။ နောက်မှ လိုအပ်သည့်အခါ ဘောက်ချာသွင်းစဉ်တွင်လည်း ထည့်နိုင်ပါသည်။ / **Customers / suppliers** — add your main customers and suppliers. You can also add them later while entering a voucher.

## အဝယ်သွင်းခြင်း · Recording a purchase

1. **အဝယ် > အဝယ်သွင်း** ကို သွားပါ။ ဖြန့်ဖြူးသူကို ရွေးပါ (မရှိသေးပါက အသစ်ဖန်တီးပါ)။ / Go to **Purchases > Purchase entry**. Choose the supplier (create one if missing).
2. ရက်စွဲကို စစ်ပါ — ဆိုင်ဆက်တင်၏ မူလရက်စွဲ ပုံစံအတိုင်း ပြထားပါမည်။ / Check the date — it follows the shop setting for the default date mode.
3. ပစ္စည်းလိုင်းများကို ထည့်ပါ — ပစ္စည်း၊ ယူနစ်၊ အရေအတွက်နှင့် ယူနစ်စျေးနှုန်းတို့ကို ဖြည့်ပါ။ စျေးနှုန်းသမိုင်းကို ပြပေးသောအခါ ယခင်စျေးဖြင့် ဖြည့်နိုင်ပါသည်။ / Add the item lines — item, unit, quantity and unit price. When price history is shown, you can fill from a previous price.
4. ငွေပေးချေမှု ပုံစံကို သတ်မှတ်ပါ (ချက်ချင်းပေး၊ အကြွေး၊ တစ်စိတ်တစ်ပိုင်းပေး)။ ငွေပေးပါက ငွေသားအကောင့်ကို ရွေးပါ။ / Set the settlement type (cash down, full credit, partial pay). If paying now, choose the money account.
5. သိမ်းပါ။ လက်ကျန်သည် ရွေးထားသော ဂိုဒေါင်ထဲသို့ ဝင်သွားပါမည်။ / Save. Stock goes into the chosen warehouse.

## အရောင်းသွင်းခြင်း · Recording a sale

1. **အရောင်း > အရောင်းသွင်း** ကို သွားပါ။ ဝယ်သူကို ရွေးပါ။ / Go to **Sales > Sales entry**. Choose the customer.
2. ရက်စွဲနှင့် ဂိုဒေါင်ကို စစ်ပါ။ / Check the date and warehouse.
3. ပစ္စည်းလိုင်းများကို ထည့်ပါ။ လျှော့စျေး ရာခိုင်နှုန်းကို လိုင်းအလိုက် သို့မဟုတ် စုစုပေါင်းအပေါ် သတ်မှတ်နိုင်ပါသည်။ / Add the item lines. Discount percent can be set per line or on the total.
4. ဆိုင်ဆက်တင်၏ `negativeStockMode` ကို စစ်ပါ — `BLOCK` ဆိုလျှင် လက်ကျန်မလောက်ပါက အရောင်းကို တားမြစ်ပါမည်၊ `WARN` ဆိုလျှင် သတိပေးပြီး ဆက်လုပ်နိုင်ပါသည်၊ `ALLOW` ဆိုလျှင် အနုတ်လက်ကျန်ကို ခွင့်ပြုပါသည်။ / Check the shop setting `negativeStockMode` — `BLOCK` stops a sale that would go below zero stock, `WARN` warns but allows it, and `ALLOW` permits negative stock.
5. ငွေလက်ခံပုံစံကို သတ်မှတ်ပါ။ ငွေချက်ချင်းလက်ခံပါက ငွေသားအကောင့်ကို ရွေးပါ။ / Set how the customer pays. If money is received now, choose the money account.
6. သိမ်းပါ။ လိုအပ်ပါက **ဘောက်ချာပုံစံ** မှ ဘောက်ချာကို ရိုက်နှိပ်ပါ။ / Save. Print the voucher from the print layout if needed.

## ငွေအပေးအယူ · Settling money

- **ရရန်** — ဝယ်သူကို ရွေးပြီး ရရှိသော ငွေကို မှတ်တမ်းတင်ပါ။ ငွေသားအကောင့်ကို ရွေးရပါမည်။ / **Receivable** — pick the customer and record the money received. A money account is required.
- **ပေးရန်** — ဖြန့်ဖြူးသူကို ရွေးပြီး ပေးချေသော ငွေကို မှတ်တမ်းတင်ပါ။ / **Payable** — pick the supplier and record the money paid.
- မှားယွင်းသော ငွေပေးချေမှုကို **ငွေလက်ခံမှတ်တမ်း / ငွေပေးမှတ်တမ်း** မှ ဖျက်နိုင်ပါသည် (ခွင့်ပြုချက်ရှိပါက)။ / A wrong payment can be deleted from the **received/paid log** (permission permitting).

## ပြန်အမ်း · Returns

1. **ပြန်အမ်း** ကို သွားပြီး အရောင်း သို့မဟုတ် အဝယ် ပြန်အမ်းကို ရွေးပါ။ / Go to **Returns** and choose a sales or purchase return.
2. မူလဘောက်ချာကို ရွေးပါ။ ပြန်အမ်းလိုင်းများသည် မူလဘောက်ချာ၏ ပစ္စည်းများမှသာ ရွေးနိုင်ပါသည်။ / Choose the original voucher. Return lines can only come from that voucher's items.
3. ပြန်အမ်းသည့်ရက်စွဲနှင့် ငွေပြန်အမ်းပုံကို သတ်မှတ်ပါ။ လိုအပ်ပါက မူလဘောက်ချာနှင့် ချိတ်ဆက်ပါ (`applied_to_transaction_id`)။ / Set the refund date and how the refund is handled. Link it to the original voucher (`applied_to_transaction_id`) if needed.
4. သိမ်းပါ။ လက်ကျန်နှင့် ကျန်ငွေကို အလိုအလျောက် ညှိပေးပါသည်။ / Save. Stock and balances are adjusted automatically.

## ချေး (ပစ္စည်းချေး) · Loans

**အရောင်း > ချေး** နှင့် **အဝယ် > ချေး** တို့သည် ဝယ်သူ/ဖြန့်ဖြူးသူထံ ချေးပေးသော ပစ္စည်းများကို စီမံပါသည်။ ချေးလိုင်းကို အရောင်း/အဝယ် ဘောက်ချာအဖြစ် ပြောင်းနိုင်သည် (`convert`)၊ သို့မဟုတ် ပြန်အမ်းအဖြစ် မှတ်တမ်းတင်နိုင်သည် (`return`)။

**Sales > Loans** and **Purchases > Loans** manage goods lent to customers/suppliers. A loan line can be converted into a sale/purchase voucher (`convert`) or recorded as returned (`return`).

## နေ့တိုင်း ပိတ်သိမ်းချိန် · End of day

1. **ဒီနေ့** စာမျက်နှာနှင့် **ရရန်/ပေးရန်** ကျန်ငွေများကို နောက်ဆုံးစစ်ပါ။ / Do a final check of **Today** and the **receivable/payable** balances.
2. **အရန်သိမ်း** မှ backup ယူပါ။ Backup တွင် database dump သာ ပါဝင်ပြီး ပြေစာဖိုင်များ မပါဝင်ပါ — ပြေစာဖိုင်တွဲများကို တူညီသောနေရာသို့ ကူးသိမ်းပါ။ / Take a backup under **Backup**. A backup contains only the database dump, not receipt files — copy the receipt folders to the same place.
3. လုပ်ဆောင်ချက်အားလုံး ပြီးစီးကြောင်း စစ်ပါ။ / Make sure all entries for the day are complete.

## အမှားပြင်ဆင်ခြင်း · Fixing mistakes

- ဘောက်ချာကို စာရင်းစာမျက်နှာမှ ဖွင့်ပြီး ပြင်ဆင်ပါ။ ပြင်ဆင်မှုသည် လက်ကျန်၊ ကျန်ငွေနှင့် ဂျာနယ်တို့ကို အလိုအလျောက် ပြန်ညှိပေးပါသည်။ / Open the voucher from its list page and edit it. Stock, balances and the journal are adjusted automatically.
- ငွေပေးချေမှု မှားပါက ငွေမှတ်တမ်းစာမျက်နှာမှ ဖျက်ပါ။ / If a payment is wrong, delete it from the payment log page.
- ဘာကိုမှ တိုက်ရိုက် database ထဲမှာ မပြင်ပါနှင့်။ ဂျာနယ်နှင့် FIFO လက်ကျန်သည် အက်ပ်မှတစ်ဆင့် တွက်ချက်ထားခြင်း ဖြစ်ပါသည်။ / Never edit the database directly. Journal and FIFO stock are computed by the app.

## ပြဿနာဖြေရှင်းခြင်း · Troubleshooting

| ပြဿနာ · Problem | စစ်ဆေးရန် · Check |
| --- | --- |
| Login မရပါ · Cannot log in | `JWT_SECRET` ကို server တွင် သတ်မှတ်ထားကြောင်း စစ်ပါ (အနည်းဆုံး ၃၂ လုံး)။ စကားဝှက်ကို Admin က ပြန်သတ်မှတ်ပေးနိုင်ပါသည်။ / Check `JWT_SECRET` is set on the server (at least 32 characters). An admin can reset the password. |
| "စာရင်းဂျာနယ် ညှိနေပါသည်" · "Journal is syncing" message | Server စဖွင့်နေဆဲ ဖြစ်နိုင်ပါသည်။ ခဏနေမှ ပြန်ဝင်ပါ။ ဆက်ဖြစ်နေပါက server log နှင့် `/ready` ကို စစ်ပါ။ / The server may still be starting. Wait and retry; if it persists, check the server log and `/ready`. |
| စာမျက်နှာ မမြင်ရပါ · A page is missing | သင်၏ role နှင့် module ခွင့်ပြုချက်ကို Admin က စစ်ပေးပါ။ / Ask an admin to check your role and module permissions. |
| လက်ကျန် မလောက်ပါ · Not enough stock | ဂိုဒေါင်မှန်ကို ရွေးထားကြောင်း၊ အဖွင့်လက်ကျန် ထည့်ထားကြောင်း စစ်ပါ။ ဆိုင်ဆက်တင်၏ လက်ကျန်ပုံစံ (`BLOCK`/`WARN`/`ALLOW`) ကိုလည်း စစ်ပါ။ / Check the warehouse is correct and opening stock was entered. Also check the shop setting for negative stock (`BLOCK`/`WARN`/`ALLOW`). |
| Backup မရပါ · Backup fails | `pg_dump` ကို `PATH` ထဲမှာ တွေ့နိုင်ကြောင်း စစ်ပါ (Windows တွင် `Program Files\PostgreSQL\<version>\bin`)။ / Check `pg_dump` is findable on `PATH` (on Windows, under `Program Files\PostgreSQL\<version>\bin`). |
