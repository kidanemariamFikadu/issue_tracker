-- AlterTable
ALTER TABLE "module_languages" ADD COLUMN     "calendar" TEXT,
ADD COLUMN     "gregorian_months" JSONB,
ADD COLUMN     "gregorian_months_reviewed" BOOLEAN NOT NULL DEFAULT false;
