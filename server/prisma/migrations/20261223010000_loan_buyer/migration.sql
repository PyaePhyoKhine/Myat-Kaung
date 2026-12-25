-- Optional buyer on loan vouchers and lines. Existing loans stay null.

ALTER TABLE "loan_vouchers" ADD COLUMN "buyer_id" TEXT;
ALTER TABLE "loan_lines" ADD COLUMN "buyer_id" TEXT;

ALTER TABLE "loan_vouchers" ADD CONSTRAINT "loan_vouchers_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "buyers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "loan_lines" ADD CONSTRAINT "loan_lines_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "buyers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "loan_vouchers_buyer_id_idx" ON "loan_vouchers"("buyer_id");
CREATE INDEX "loan_lines_buyer_id_idx" ON "loan_lines"("buyer_id");
