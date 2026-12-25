-- Snapshot opening-stock base quantity so a later unit conversion cannot rewrite history.
ALTER TABLE "opening_stock_lines" ADD COLUMN "qty_base" DECIMAL(18,6);

UPDATE "opening_stock_lines" AS line
SET "qty_base" = ROUND(line.quantity * unit.quantity_in_base, 6)
FROM "item_units" AS unit
WHERE line.unit_id = unit.id;

ALTER TABLE "opening_stock_lines" ALTER COLUMN "qty_base" SET NOT NULL;
