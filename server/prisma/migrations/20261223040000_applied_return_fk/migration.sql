-- applied_to_transaction_id becomes a real FK with ON DELETE RESTRICT.
-- Repair dangling ids to the source voucher when possible; abort if any remain.
-- Take a database backup before applying this on production.

UPDATE "sales_returns" AS sr
SET "applied_to_transaction_id" = sr."sale_id"
WHERE sr."applied_to_transaction_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "sale_transactions" st WHERE st."id" = sr."applied_to_transaction_id"
  )
  AND EXISTS (
    SELECT 1 FROM "sale_transactions" st WHERE st."id" = sr."sale_id"
  );

UPDATE "purchase_returns" AS pr
SET "applied_to_transaction_id" = pr."purchase_id"
WHERE pr."applied_to_transaction_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "purchase_transactions" pt WHERE pt."id" = pr."applied_to_transaction_id"
  )
  AND EXISTS (
    SELECT 1 FROM "purchase_transactions" pt WHERE pt."id" = pr."purchase_id"
  );

DO $$
DECLARE
  dangling_sales integer;
  dangling_purchases integer;
BEGIN
  SELECT COUNT(*) INTO dangling_sales
  FROM "sales_returns" sr
  WHERE sr."applied_to_transaction_id" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "sale_transactions" st WHERE st."id" = sr."applied_to_transaction_id"
    );

  SELECT COUNT(*) INTO dangling_purchases
  FROM "purchase_returns" pr
  WHERE pr."applied_to_transaction_id" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "purchase_transactions" pt WHERE pt."id" = pr."applied_to_transaction_id"
    );

  IF dangling_sales > 0 OR dangling_purchases > 0 THEN
    RAISE EXCEPTION
      'applied_to_transaction_id still dangling after repair (sales_returns=%, purchase_returns=%); restore from backup and fix the rows',
      dangling_sales,
      dangling_purchases;
  END IF;
END $$;

CREATE INDEX "sales_returns_applied_to_transaction_id_idx"
  ON "sales_returns"("applied_to_transaction_id");

CREATE INDEX "purchase_returns_applied_to_transaction_id_idx"
  ON "purchase_returns"("applied_to_transaction_id");

ALTER TABLE "sales_returns"
  ADD CONSTRAINT "sales_returns_applied_to_transaction_id_fkey"
  FOREIGN KEY ("applied_to_transaction_id") REFERENCES "sale_transactions"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "purchase_returns"
  ADD CONSTRAINT "purchase_returns_applied_to_transaction_id_fkey"
  FOREIGN KEY ("applied_to_transaction_id") REFERENCES "purchase_transactions"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
