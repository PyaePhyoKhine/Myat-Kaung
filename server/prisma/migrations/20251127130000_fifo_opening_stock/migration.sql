-- Additive FIFO tables. Does not delete or rewrite purchase, sale, payment, or stock rows.

CREATE TABLE "opening_stock_vouchers" (
    "id" TEXT NOT NULL,
    "voucher_date" DATE NOT NULL,
    "sequence" INTEGER NOT NULL,
    "location_id" TEXT NOT NULL,
    "note" TEXT,
    "total_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "opening_stock_vouchers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "opening_stock_lines" (
    "id" TEXT NOT NULL,
    "voucher_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "quantity" DECIMAL(18,6) NOT NULL,
    "unit_cost" DECIMAL(18,2) NOT NULL,
    "line_amount" DECIMAL(18,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "opening_stock_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_cost_layers" (
    "id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "received_on" DATE NOT NULL,
    "sort_key" TEXT NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "qty_remaining" DECIMAL(18,6) NOT NULL,
    "cost_remaining" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "inventory_cost_layers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_cost_allocations" (
    "id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "qty" DECIMAL(18,6) NOT NULL,
    "cost" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "inventory_cost_allocations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "opening_stock_vouchers_location_id_voucher_date_idx" ON "opening_stock_vouchers"("location_id", "voucher_date");
CREATE UNIQUE INDEX "opening_stock_vouchers_voucher_date_sequence_key" ON "opening_stock_vouchers"("voucher_date", "sequence");
CREATE INDEX "opening_stock_lines_voucher_id_idx" ON "opening_stock_lines"("voucher_id");
CREATE INDEX "opening_stock_lines_item_id_idx" ON "opening_stock_lines"("item_id");
CREATE INDEX "inventory_cost_layers_item_id_location_id_sort_key_idx" ON "inventory_cost_layers"("item_id", "location_id", "sort_key");
CREATE INDEX "inventory_cost_layers_source_type_source_id_idx" ON "inventory_cost_layers"("source_type", "source_id");
CREATE INDEX "inventory_cost_allocations_item_id_idx" ON "inventory_cost_allocations"("item_id");
CREATE INDEX "inventory_cost_allocations_source_type_source_id_idx" ON "inventory_cost_allocations"("source_type", "source_id");

ALTER TABLE "opening_stock_vouchers" ADD CONSTRAINT "opening_stock_vouchers_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opening_stock_lines" ADD CONSTRAINT "opening_stock_lines_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "opening_stock_vouchers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opening_stock_lines" ADD CONSTRAINT "opening_stock_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opening_stock_lines" ADD CONSTRAINT "opening_stock_lines_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "item_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_cost_layers" ADD CONSTRAINT "inventory_cost_layers_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_cost_layers" ADD CONSTRAINT "inventory_cost_layers_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "inventory_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
