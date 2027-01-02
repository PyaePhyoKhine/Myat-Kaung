# Database migration လမ်းညွှန်

Schema သည် `server/prisma/schema.prisma` တွင် ရှိပါသည်။ Database ပြောင်းလဲရန် **migration ကိုသာ** သုံးပါ။

```
npm run db:migrate          # repository root မှ
npm run db:migrate:status   # အခြေအနေ ကြည့်ရန်
```

**`prisma db push` ကို မသုံးပါနှင့်။** CHECK စည်းမျဉ်းနှင့် trigger များ မပါဝင်ဘဲ ဖြစ်သွားနိုင်ပါသည်။

## Migration ၁၈ ခု

| # | အမည် | လုပ်ဆောင်ချက် |
| --- | --- | --- |
| 1 | `20251127000000_init` | အခြေခံ ဇယားများ |
| 2 | `20251127130000_fifo_opening_stock` | အဖွင့်ကုန်လက်ကျန်၊ FIFO |
| 3 | `20251127140000_min_qty_shop_setting` | အနည်းဆုံးလက်ကျန်၊ ဆိုင်ဆက်တင် |
| 4 | `20251127150000_cash_returns_adjustments` | ငွေသား/ဘဏ်၊ အသုံးစရိတ်၊ ပြန်အမ်း |
| 5 | `20261128043000_opening_stock_qty_base` | အဖွင့်ကုန်၏ base အရေအတွက် |
| 6 | `20261128043100_seed_chart_if_missing` | မရှိသေးသော စာရင်းကုဒ်၊ ဂိုဒေါင်၊ ငွေသားအကောင့် |
| 7 | `20261201162300_expense_receipt_status_sha256` | ပြေစာ အခြေအနေနှင့် hash |
| 8 | `20261203120000_user_token_version` | Password ပြောင်းလျှင် login ဟောင်း ပိတ်ရန် |
| 9 | `20261203130000_audit_log_user_set_null` | User ဖျက်လည်း မှတ်တမ်းကျန်ရန် |
| 10 | `20261203140000_check_constraints` | အရေအတွက်၊ ဈေး၊ ငွေပမာဏ စည်းမျဉ်း |
| 11 | `20261216023306_add_line_book_order` | စာရင်းကြောင်း အစဉ် |
| 12 | `20261221120000_shop_settings_loans_cash` | ချေးစာရင်း၊ ဆက်တင်အသစ်များ |
| 13 | `20261223010000_loan_buyer` | ချေးစာရင်းတွင် ဝယ်သူ |
| 14 | `20261223020000_loan_seq_return_price` | ချေး အမှတ်စဉ် မထပ်ရန် |
| 15 | `20261223030000_payment_money_account_required` | ငွေပေးချေမှုတွင် ငွေအကောင့် မဖြစ်မနေ |
| 16 | `20261223040000_applied_return_fk` | ပြန်အမ်းငွေ နှုတ်သော voucher ချိတ်ဆက်မှု |
| 17 | `20261224000000_integrity_rules` | Journal ညီရမည်၊ unit သည် ပစ္စည်းနှင့် ကိုက်ရမည်၊ ချေး party မှန်ရမည် |
| 18 | `20261225000000_idempotency_keys` | ထပ်ပို့ request ကို server ပြန်စပြီးလည်း မှတ်ရန် |

ငွေသည် `DECIMAL(18,2)`၊ အရေအတွက်သည် `DECIMAL(18,6)` ဖြစ်ပါသည်။

## Upgrade မလုပ်မီ

1. Backup ယူပါ။
2. ဒေတာ စစ်ပါ (ဖတ်ရုံသာ): `psql -h 127.0.0.1 -U postgres -d myat_kaung -f scripts/check-data.sql`
   - `(0 rows)` ဖြစ်ရပါမည်။ Migration 17 မတင်ရသေးပါက `#12` အပြင် အခြား row များကို အထူးစစ်ပါ။
3. Migration fail ဖြစ်ပါက ဒေတာကို ကိုယ်တိုင် ဖျက်/ပြင်ခြင်း မလုပ်ဘဲ error ကို သိမ်းပြီး backup မှ ပြန်ထားပါ။
