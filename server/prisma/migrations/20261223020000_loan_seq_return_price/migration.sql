-- Unique loan running number per party type and date.
-- Return unit prices keep 6 decimal places so pack splits stay aligned with line amounts.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "loan_vouchers"
    GROUP BY "party_type", "loan_date", "sequence"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'loan_vouchers has duplicate party_type/loan_date/sequence rows';
  END IF;
END $$;

CREATE UNIQUE INDEX "loan_vouchers_party_type_loan_date_sequence_key"
  ON "loan_vouchers"("party_type", "loan_date", "sequence");

ALTER TABLE "sales_return_lines"
  ALTER COLUMN "unit_price" TYPE DECIMAL(18, 6);

ALTER TABLE "purchase_return_lines"
  ALTER COLUMN "unit_price" TYPE DECIMAL(18, 6);
