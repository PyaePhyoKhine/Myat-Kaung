-- Receipt recovery fields. Existing receipts become READY and keep a null checksum.
-- Duplicate stored names abort the migration before any receipt row is changed.

DO $$
DECLARE
  duplicate_report text;
BEGIN
  SELECT string_agg(format('%s (%s rows)', stored_name, row_count), ', ' ORDER BY stored_name)
  INTO duplicate_report
  FROM (
    SELECT "stored_name", COUNT(*) AS row_count
    FROM "expense_receipts"
    WHERE "stored_name" IS NOT NULL
    GROUP BY "stored_name"
    HAVING COUNT(*) > 1
  ) AS duplicates;

  IF duplicate_report IS NOT NULL THEN
    RAISE EXCEPTION 'Migration aborted: expense_receipts.stored_name has duplicates, so the unique index was not created and no receipt rows were changed. Duplicates: %', duplicate_report;
  END IF;
END $$;

ALTER TABLE "expense_receipts" ADD COLUMN "sha256" TEXT;

ALTER TABLE "expense_receipts" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'READY';

CREATE UNIQUE INDEX "expense_receipts_stored_name_key" ON "expense_receipts"("stored_name");

CREATE INDEX "expense_receipts_status_idx" ON "expense_receipts"("status");
