-- AlterTable
ALTER TABLE "purchase_lines" ADD COLUMN     "book_order" INTEGER;

-- AlterTable
ALTER TABLE "sale_lines" ADD COLUMN     "book_order" INTEGER;
