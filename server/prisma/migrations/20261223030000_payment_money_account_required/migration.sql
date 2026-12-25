-- Require money_account_id on sale, purchase, and opening-stock payments.
-- Backfill any remaining nulls to the default cash money account before SET NOT NULL.
-- Take a database backup before applying this on production.

UPDATE "sale_payments"
SET "money_account_id" = (
  SELECT ma."id"
  FROM "money_accounts" ma
  JOIN "accounts" a ON a."id" = ma."account_id"
  WHERE a."system_role" = 'CASH' OR a."code" = '1000'
  ORDER BY CASE WHEN a."system_role" = 'CASH' THEN 0 ELSE 1 END
  LIMIT 1
)
WHERE "money_account_id" IS NULL;

UPDATE "purchase_payments"
SET "money_account_id" = (
  SELECT ma."id"
  FROM "money_accounts" ma
  JOIN "accounts" a ON a."id" = ma."account_id"
  WHERE a."system_role" = 'CASH' OR a."code" = '1000'
  ORDER BY CASE WHEN a."system_role" = 'CASH' THEN 0 ELSE 1 END
  LIMIT 1
)
WHERE "money_account_id" IS NULL;

UPDATE "opening_stock_payments"
SET "money_account_id" = (
  SELECT ma."id"
  FROM "money_accounts" ma
  JOIN "accounts" a ON a."id" = ma."account_id"
  WHERE a."system_role" = 'CASH' OR a."code" = '1000'
  ORDER BY CASE WHEN a."system_role" = 'CASH' THEN 0 ELSE 1 END
  LIMIT 1
)
WHERE "money_account_id" IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "sale_payments" WHERE "money_account_id" IS NULL)
     OR EXISTS (SELECT 1 FROM "purchase_payments" WHERE "money_account_id" IS NULL)
     OR EXISTS (SELECT 1 FROM "opening_stock_payments" WHERE "money_account_id" IS NULL) THEN
    RAISE EXCEPTION 'money_account_id backfill failed; restore from backup and fix cash account seed';
  END IF;
END $$;

ALTER TABLE "sale_payments" ALTER COLUMN "money_account_id" SET NOT NULL;
ALTER TABLE "purchase_payments" ALTER COLUMN "money_account_id" SET NOT NULL;
ALTER TABLE "opening_stock_payments" ALTER COLUMN "money_account_id" SET NOT NULL;
