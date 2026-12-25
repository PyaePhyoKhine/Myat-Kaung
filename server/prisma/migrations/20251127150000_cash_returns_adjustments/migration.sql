-- Cash, bank, expenses, returns, opening payable portion, and costed stock adjustments.
-- Existing voucher rows stay. New amounts default to zero.

ALTER TABLE "stock_adjustments" ADD COLUMN "unit_cost" DECIMAL(18,2);
ALTER TABLE "stock_adjustments" ADD COLUMN "cost_confirmed" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "purchase_transactions" ADD COLUMN "return_credit" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "sale_transactions" ADD COLUMN "return_credit" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "purchase_payments" ADD COLUMN "money_account_id" TEXT;
ALTER TABLE "sale_payments" ADD COLUMN "money_account_id" TEXT;

ALTER TABLE "opening_stock_vouchers" ADD COLUMN "supplier_id" TEXT;
ALTER TABLE "opening_stock_vouchers" ADD COLUMN "payable_amount" DECIMAL(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "opening_stock_vouchers" ADD COLUMN "paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0;

ALTER TABLE "shop_settings" ADD COLUMN "require_expense_receipt" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "money_accounts" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "money_accounts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "money_accounts_account_id_key" ON "money_accounts"("account_id");

CREATE TABLE "expense_vouchers" (
    "id" TEXT NOT NULL,
    "expense_date" DATE NOT NULL,
    "sequence" INTEGER NOT NULL,
    "account_id" TEXT NOT NULL,
    "money_account_id" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "method" TEXT,
    "note" TEXT,
    "reference" TEXT,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "expense_vouchers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "expense_vouchers_expense_date_sequence_key" ON "expense_vouchers"("expense_date", "sequence");
CREATE INDEX "expense_vouchers_money_account_id_expense_date_idx" ON "expense_vouchers"("money_account_id", "expense_date");

CREATE TABLE "expense_receipts" (
    "id" TEXT NOT NULL,
    "expense_id" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "stored_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "expense_receipts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bank_reconciliations" (
    "id" TEXT NOT NULL,
    "money_account_id" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "opening_balance" DECIMAL(18,2) NOT NULL,
    "closing_balance" DECIMAL(18,2) NOT NULL,
    "note" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "bank_reconciliations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bank_reconciliations_money_account_id_period_start_idx" ON "bank_reconciliations"("money_account_id", "period_start");

CREATE TABLE "bank_statement_lines" (
    "id" TEXT NOT NULL,
    "reconciliation_id" TEXT NOT NULL,
    "line_date" DATE NOT NULL,
    "direction" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "matched_type" TEXT,
    "matched_id" TEXT,
    CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bank_statement_lines_reconciliation_id_idx" ON "bank_statement_lines"("reconciliation_id");

CREATE TABLE "opening_stock_payments" (
    "id" TEXT NOT NULL,
    "voucher_id" TEXT NOT NULL,
    "payment_date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "money_account_id" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "opening_stock_payments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "opening_stock_payments_voucher_id_idx" ON "opening_stock_payments"("voucher_id");

CREATE TABLE "sales_returns" (
    "id" TEXT NOT NULL,
    "sale_id" TEXT NOT NULL,
    "return_date" DATE NOT NULL,
    "sequence" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "total_amount" DECIMAL(18,2) NOT NULL,
    "refund_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "ar_reduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "money_account_id" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sales_returns_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sales_returns_return_date_sequence_key" ON "sales_returns"("return_date", "sequence");
CREATE INDEX "sales_returns_sale_id_idx" ON "sales_returns"("sale_id");

CREATE TABLE "sales_return_lines" (
    "id" TEXT NOT NULL,
    "return_id" TEXT NOT NULL,
    "sale_line_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "quantity" DECIMAL(18,6) NOT NULL,
    "unit_price" DECIMAL(18,2) NOT NULL,
    "discount_percent" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "line_amount" DECIMAL(18,2) NOT NULL,
    "confirmed_unit_cost" DECIMAL(18,2),
    "cost_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "sales_return_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sales_return_lines_return_id_idx" ON "sales_return_lines"("return_id");
CREATE INDEX "sales_return_lines_sale_line_id_idx" ON "sales_return_lines"("sale_line_id");

CREATE TABLE "purchase_returns" (
    "id" TEXT NOT NULL,
    "purchase_id" TEXT NOT NULL,
    "return_date" DATE NOT NULL,
    "sequence" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "total_amount" DECIMAL(18,2) NOT NULL,
    "refund_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "ap_reduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "money_account_id" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "purchase_returns_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_returns_return_date_sequence_key" ON "purchase_returns"("return_date", "sequence");
CREATE INDEX "purchase_returns_purchase_id_idx" ON "purchase_returns"("purchase_id");

CREATE TABLE "purchase_return_lines" (
    "id" TEXT NOT NULL,
    "return_id" TEXT NOT NULL,
    "purchase_line_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "quantity" DECIMAL(18,6) NOT NULL,
    "unit_price" DECIMAL(18,2) NOT NULL,
    "discount_percent" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "line_amount" DECIMAL(18,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "purchase_return_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "purchase_return_lines_return_id_idx" ON "purchase_return_lines"("return_id");
CREATE INDEX "purchase_return_lines_purchase_line_id_idx" ON "purchase_return_lines"("purchase_line_id");

ALTER TABLE "opening_stock_vouchers" ADD CONSTRAINT "opening_stock_vouchers_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_payments" ADD CONSTRAINT "purchase_payments_money_account_id_fkey" FOREIGN KEY ("money_account_id") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_money_account_id_fkey" FOREIGN KEY ("money_account_id") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "money_accounts" ADD CONSTRAINT "money_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expense_vouchers" ADD CONSTRAINT "expense_vouchers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expense_vouchers" ADD CONSTRAINT "expense_vouchers_money_account_id_fkey" FOREIGN KEY ("money_account_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "expense_receipts" ADD CONSTRAINT "expense_receipts_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expense_vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_money_account_id_fkey" FOREIGN KEY ("money_account_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_reconciliation_id_fkey" FOREIGN KEY ("reconciliation_id") REFERENCES "bank_reconciliations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opening_stock_payments" ADD CONSTRAINT "opening_stock_payments_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "opening_stock_vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opening_stock_payments" ADD CONSTRAINT "opening_stock_payments_money_account_id_fkey" FOREIGN KEY ("money_account_id") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sale_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_money_account_id_fkey" FOREIGN KEY ("money_account_id") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "sales_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_sale_line_id_fkey" FOREIGN KEY ("sale_line_id") REFERENCES "sale_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "item_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchase_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_money_account_id_fkey" FOREIGN KEY ("money_account_id") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_purchase_line_id_fkey" FOREIGN KEY ("purchase_line_id") REFERENCES "purchase_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "item_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
