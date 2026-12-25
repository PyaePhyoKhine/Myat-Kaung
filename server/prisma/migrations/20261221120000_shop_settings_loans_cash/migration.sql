-- Shop defaults, per-user last voucher date, cash backfill, return dates, loans.

ALTER TABLE "users" ADD COLUMN "last_used_voucher_date" DATE;

ALTER TABLE "shop_settings" ADD COLUMN "negative_stock_mode" TEXT NOT NULL DEFAULT 'BLOCK';
ALTER TABLE "shop_settings" ADD COLUMN "default_date_mode" TEXT NOT NULL DEFAULT 'TODAY';
ALTER TABLE "shop_settings" ADD COLUMN "default_settlement" TEXT NOT NULL DEFAULT 'FULL_CREDIT';

INSERT INTO "shop_settings" ("id", "require_expense_receipt", "negative_stock_mode", "default_date_mode", "default_settlement", "updated_at")
SELECT 'shop', false, 'BLOCK', 'TODAY', 'FULL_CREDIT', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "shop_settings" WHERE "id" = 'shop');

ALTER TABLE "sale_lines" ADD COLUMN "provisional_unit_cost" DECIMAL(18,2);
ALTER TABLE "sale_lines" ADD COLUMN "cost_confirmed" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "sale_lines" ADD COLUMN "loan_line_id" TEXT;
ALTER TABLE "purchase_lines" ADD COLUMN "loan_line_id" TEXT;

ALTER TABLE "sales_returns" ADD COLUMN "refund_date" DATE;
ALTER TABLE "sales_returns" ADD COLUMN "applied_to_transaction_id" TEXT;
ALTER TABLE "purchase_returns" ADD COLUMN "refund_date" DATE;
ALTER TABLE "purchase_returns" ADD COLUMN "applied_to_transaction_id" TEXT;

UPDATE "sales_returns" SET "refund_date" = "return_date" WHERE "refund_amount" > 0 AND "refund_date" IS NULL;
UPDATE "purchase_returns" SET "refund_date" = "return_date" WHERE "refund_amount" > 0 AND "refund_date" IS NULL;
UPDATE "sales_returns" SET "applied_to_transaction_id" = "sale_id" WHERE "applied_to_transaction_id" IS NULL;
UPDATE "purchase_returns" SET "applied_to_transaction_id" = "purchase_id" WHERE "applied_to_transaction_id" IS NULL;

-- Ensure chart 1000 and the default cash money account exist, then attach null payment/return rows.
INSERT INTO "accounts" ("id", "code", "name", "type", "system_role", "description", "active", "sort_order", "updated_at")
SELECT 'acct_1000', '1000', 'ငွေသား', 'ASSET', 'CASH', 'လက်ငင်းငွေ။ အရောင်းငွေရ နဲ့ အဝယ်ငွေပေးကို ဒီစာရင်းထဲ တင်သည်', true, 10, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "accounts" WHERE "code" = '1000' OR "system_role" = 'CASH');

INSERT INTO "money_accounts" ("id", "name", "kind", "account_id", "active")
SELECT 'money_cash', 'ငွေသား', 'CASH', "accounts"."id", true
FROM "accounts"
WHERE "accounts"."system_role" = 'CASH'
  AND NOT EXISTS (SELECT 1 FROM "money_accounts" WHERE "money_accounts"."account_id" = "accounts"."id");

UPDATE "sale_payments"
SET "money_account_id" = (
  SELECT "money_accounts"."id"
  FROM "money_accounts"
  INNER JOIN "accounts" ON "accounts"."id" = "money_accounts"."account_id"
  WHERE "accounts"."system_role" = 'CASH'
  LIMIT 1
)
WHERE "money_account_id" IS NULL;

UPDATE "purchase_payments"
SET "money_account_id" = (
  SELECT "money_accounts"."id"
  FROM "money_accounts"
  INNER JOIN "accounts" ON "accounts"."id" = "money_accounts"."account_id"
  WHERE "accounts"."system_role" = 'CASH'
  LIMIT 1
)
WHERE "money_account_id" IS NULL;

UPDATE "opening_stock_payments"
SET "money_account_id" = (
  SELECT "money_accounts"."id"
  FROM "money_accounts"
  INNER JOIN "accounts" ON "accounts"."id" = "money_accounts"."account_id"
  WHERE "accounts"."system_role" = 'CASH'
  LIMIT 1
)
WHERE "money_account_id" IS NULL;

UPDATE "sales_returns"
SET "money_account_id" = (
  SELECT "money_accounts"."id"
  FROM "money_accounts"
  INNER JOIN "accounts" ON "accounts"."id" = "money_accounts"."account_id"
  WHERE "accounts"."system_role" = 'CASH'
  LIMIT 1
)
WHERE "money_account_id" IS NULL AND "refund_amount" > 0;

UPDATE "purchase_returns"
SET "money_account_id" = (
  SELECT "money_accounts"."id"
  FROM "money_accounts"
  INNER JOIN "accounts" ON "accounts"."id" = "money_accounts"."account_id"
  WHERE "accounts"."system_role" = 'CASH'
  LIMIT 1
)
WHERE "money_account_id" IS NULL AND "refund_amount" > 0;

CREATE TABLE "loan_vouchers" (
    "id" TEXT NOT NULL,
    "party_type" TEXT NOT NULL,
    "customer_id" TEXT,
    "supplier_id" TEXT,
    "loan_date" DATE NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "location_id" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loan_vouchers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "loan_lines" (
    "id" TEXT NOT NULL,
    "voucher_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "quantity" DECIMAL(18,6) NOT NULL,
    "qty_base" DECIMAL(18,6) NOT NULL,
    "remaining_qty" DECIMAL(18,6) NOT NULL,
    "remaining_qty_base" DECIMAL(18,6) NOT NULL,
    "converted_qty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "returned_qty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "provisional_unit_cost" DECIMAL(18,2),
    "cost_confirmed" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loan_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "loan_vouchers_party_type_loan_date_idx" ON "loan_vouchers"("party_type", "loan_date");
CREATE INDEX "loan_vouchers_customer_id_loan_date_idx" ON "loan_vouchers"("customer_id", "loan_date");
CREATE INDEX "loan_vouchers_supplier_id_loan_date_idx" ON "loan_vouchers"("supplier_id", "loan_date");
CREATE INDEX "loan_lines_voucher_id_idx" ON "loan_lines"("voucher_id");
CREATE INDEX "loan_lines_item_id_idx" ON "loan_lines"("item_id");
CREATE INDEX "loan_lines_status_idx" ON "loan_lines"("status");
CREATE INDEX "sale_lines_loan_line_id_idx" ON "sale_lines"("loan_line_id");
CREATE INDEX "purchase_lines_loan_line_id_idx" ON "purchase_lines"("loan_line_id");

ALTER TABLE "loan_vouchers" ADD CONSTRAINT "loan_vouchers_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "loan_vouchers" ADD CONSTRAINT "loan_vouchers_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "loan_vouchers" ADD CONSTRAINT "loan_vouchers_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loan_lines" ADD CONSTRAINT "loan_lines_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "loan_vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loan_lines" ADD CONSTRAINT "loan_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loan_lines" ADD CONSTRAINT "loan_lines_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "item_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_loan_line_id_fkey" FOREIGN KEY ("loan_line_id") REFERENCES "loan_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_loan_line_id_fkey" FOREIGN KEY ("loan_line_id") REFERENCES "loan_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
