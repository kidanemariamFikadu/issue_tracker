-- AlterTable
ALTER TABLE "users" ADD COLUMN     "two_factor_last_step" INTEGER,
ADD COLUMN     "two_factor_pending_secret" TEXT;
