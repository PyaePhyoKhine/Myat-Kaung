-- Domain CHECKs. Existing rows that violate these cause this migration to fail
-- (no data rewrite). Run docs/CHECK-PRECHECK.sql before deploying.

ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_discount_percent_range" CHECK ("discount_percent" >= 0 AND "discount_percent" <= 100);
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_unit_price_nonnegative" CHECK ("unit_price" >= 0);

ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_discount_percent_range" CHECK ("discount_percent" >= 0 AND "discount_percent" <= 100);
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_unit_price_nonnegative" CHECK ("unit_price" >= 0);

ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "purchase_payments" ADD CONSTRAINT "purchase_payments_amount_positive" CHECK ("amount" > 0);

ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_debit_credit_exclusive" CHECK (
  "debit" >= 0
  AND "credit" >= 0
  AND NOT ("debit" > 0 AND "credit" > 0)
);
