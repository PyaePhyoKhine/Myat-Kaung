-- Keep audit rows when a user is deleted; snapshot email at write time.
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_user_id_fkey";

ALTER TABLE "audit_logs" ALTER COLUMN "user_id" DROP NOT NULL;

ALTER TABLE "audit_logs" ADD COLUMN "user_email" TEXT;

ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
