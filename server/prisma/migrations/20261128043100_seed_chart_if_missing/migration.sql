-- First-time chart, locations, and default cash. Existing rows are not updated.

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_1000', '1000', 'ငွေသား', 'ASSET', 'CASH', 'လက်ငင်းငွေ။ အရောင်းငွေရ နဲ့ အဝယ်ငွေပေးကို ဒီစာရင်းထဲ တင်သည်', true, 10, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '1000' OR "system_role" = 'CASH');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_1100', '1100', 'ရရန်ရှိ', 'ASSET', 'AR', 'ဖောက်သည်ထံမှ ရရန်ကျန်', true, 20, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '1100' OR "system_role" = 'AR');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_1200', '1200', 'ကုန်ပစ္စည်းလက်ကျန်', 'ASSET', 'INVENTORY', 'ကုန်လက်ကျန်တန်ဖိုး။ အဝယ်နှင့် အဖွင့်လက်ကျန်ကို ဒီထဲ တင်ပြီး အရောင်းတွင် FIFO ဖြင့် နှုတ်သည်', true, 30, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '1200' OR "system_role" = 'INVENTORY');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_2000', '2000', 'ပေးရန်ရှိ', 'LIABILITY', 'AP', 'ကုန်သည်များသို့ ပေးရန်ကျန်', true, 40, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '2000' OR "system_role" = 'AP');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_3000', '3000', 'အရင်းအနှီး', 'EQUITY', 'EQUITY', 'ပိုင်ရှင်အရင်း။ အဖွင့်ကုန်လက်ကျန်ကို ဒီစာရင်းသို့ မတင်ပါ', true, 50, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '3000' OR "system_role" = 'EQUITY');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_3100', '3100', 'အဖွင့်လက်ကျန်အရင်း', 'EQUITY', 'OPENING_EQUITY', 'အဖွင့်ကုန်လက်ကျန် voucher အတွက် သီးခြားစာရင်း။ ပေးရန်မဟုတ်ပါ။ အရင်းအနှီး 3000 နှင့် မရောပါ', true, 55, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '3100' OR "system_role" = 'OPENING_EQUITY');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_4000', '4000', 'အရောင်းဝင်ငွေ', 'INCOME', 'SALES', 'အရောင်းစာရင်း စုစုပေါင်း။ အရောင်းပြန်အမ်းလျှင် ဒီစာရင်းကို ပြန်လျှော့သည်', true, 60, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '4000' OR "system_role" = 'SALES');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_4200', '4200', 'ကုန်ပစ္စည်းပိုတွေ့ဝင်ငွေ', 'INCOME', 'STOCK_GAIN', 'အတည်ပြုထားသော လက်ကျန်တိုးတန်ဖိုး', true, 65, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '4200' OR "system_role" = 'STOCK_GAIN');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_5000', '5000', 'အဝယ်ကုန်ကျစရိတ်', 'EXPENSE', 'PURCHASES', 'လက်ဖြင့်တင်သော အဝယ်စရိတ်။ ပစ္စည်းအဝယ်ကို ကုန်လက်ကျန်ထဲ တင်ပြီး ဒီစာရင်းသို့ မတင်တော့ပါ', true, 70, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '5000' OR "system_role" = 'PURCHASES');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_5100', '5100', 'ကုန်ရောင်းရင်ကုန်ကျစရိတ်', 'EXPENSE', 'COGS', 'အရောင်းလိုင်း၏ FIFO ကုန်ကျစရိတ်', true, 75, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '5100' OR "system_role" = 'COGS');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_5200', '5200', 'ကုန်ပစ္စည်းဆုံးရှုံးမှု', 'EXPENSE', 'INVENTORY_LOSS', 'လက်ကျန်လျော့မှု၏ FIFO ကုန်ကျစရိတ်', true, 76, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '5200' OR "system_role" = 'INVENTORY_LOSS');

INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_5300', '5300', 'အဝယ်ပြန်အမ်းကွာခြားချက်', 'EXPENSE', 'PURCHASE_RETURN_VARIANCE', 'Purchase Return Variance. အဝယ်ပြန်အမ်းတွင် FIFO ကုန်ကျနှင့် ပေးရန်လျှော့ပမာဏ ကွာခြားချက်။ အဝယ်ကုန်ကျစရိတ် 5000 မဟုတ်ပါ', true, 77, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '5300' OR "system_role" = 'PURCHASE_RETURN_VARIANCE');

INSERT INTO "accounts" ("id", "code", "name", "type", "description", "active", "sort_order", "updated_at")
SELECT v.id, v.code, v.name, v.type, v.description, true, v.sort_order, CURRENT_TIMESTAMP
FROM (
  VALUES
    ('acct_4100'::text, '4100'::text, 'အခြားဝင်ငွေ'::text, 'INCOME'::text, NULL::text, 80),
    ('acct_6100'::text, '6100'::text, 'လခစရိတ်'::text, 'EXPENSE'::text, NULL::text, 90),
    ('acct_6200'::text, '6200'::text, 'ငှားရမ်းစရိတ်'::text, 'EXPENSE'::text, NULL::text, 100),
    ('acct_6300'::text, '6300'::text, 'မီးနှင့်ရေ'::text, 'EXPENSE'::text, NULL::text, 110),
    ('acct_6400'::text, '6400'::text, 'သယ်ယူပို့ဆောင်စရိတ်'::text, 'EXPENSE'::text, NULL::text, 120),
    ('acct_6900'::text, '6900'::text, 'အခြားစရိတ်'::text, 'EXPENSE'::text, NULL::text, 130)
) AS v(id, code, name, type, description, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "system_role" IS NULL)
  AND NOT EXISTS (SELECT 1 FROM "accounts" existing WHERE existing."code" = v.code);

INSERT INTO "inventory_locations" ("id", "code", "name", "kind", "is_default", "active", "sort_order", "updated_at")
SELECT 'loc_main', 'MAIN', 'ပင်ရင်းဆိုင်', 'SHOP', true, true, 0, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "inventory_locations" WHERE "id" = 'loc_main' OR "code" = 'MAIN');

INSERT INTO "inventory_locations" ("id", "code", "name", "kind", "is_default", "active", "sort_order", "updated_at")
SELECT 'loc_br01', 'BR01', 'ဆိုင်ခွဲ-၀၁', 'SHOP', false, true, 1, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "inventory_locations" WHERE "id" = 'loc_br01' OR "code" = 'BR01');

INSERT INTO "inventory_locations" ("id", "code", "name", "kind", "is_default", "active", "sort_order", "updated_at")
SELECT 'loc_wh01', 'WH01', 'ဂိုဒေါင်-၀၁', 'WAREHOUSE', false, true, 2, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "inventory_locations" WHERE "id" = 'loc_wh01' OR "code" = 'WH01');

INSERT INTO "inventory_locations" ("id", "code", "name", "kind", "is_default", "active", "sort_order", "updated_at")
SELECT 'loc_wh02', 'WH02', 'ဂိုဒေါင်-၀၂', 'WAREHOUSE', false, true, 3, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "inventory_locations" WHERE "id" = 'loc_wh02' OR "code" = 'WH02');

INSERT INTO "money_accounts" ("id", "name", "kind", "account_id", "active")
SELECT 'money_cash', 'ငွေသား', 'CASH', "accounts"."id", true
FROM "accounts"
WHERE "accounts"."system_role" = 'CASH'
  AND NOT EXISTS (SELECT 1 FROM "money_accounts" WHERE "money_accounts"."account_id" = "accounts"."id");
