-- Adds optional minimum stock and an overdue-day setting. Existing rows stay. Null means "not configured".

ALTER TABLE "items" ADD COLUMN "min_qty" DECIMAL(18,6);

CREATE TABLE "shop_settings" (
    "id" TEXT NOT NULL DEFAULT 'shop',
    "overdue_after_days" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shop_settings_pkey" PRIMARY KEY ("id")
);
