-- CreateEnum
CREATE TYPE "IssueSource" AS ENUM ('staff', 'embed');

-- DropForeignKey
ALTER TABLE "issue_comments" DROP CONSTRAINT "issue_comments_created_by_fkey";

-- DropForeignKey
ALTER TABLE "issue_reports" DROP CONSTRAINT "issue_reports_created_by_fkey";

-- AlterTable
ALTER TABLE "issue_comments" ADD COLUMN     "external_reporter_id" UUID,
ADD COLUMN     "visible_to_reporter" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "created_by" DROP NOT NULL;

-- AlterTable
ALTER TABLE "issue_reports" ADD COLUMN     "client_context" JSONB,
ADD COLUMN     "external_reporter_id" UUID,
ADD COLUMN     "source" "IssueSource" NOT NULL DEFAULT 'staff',
ALTER COLUMN "created_by" DROP NOT NULL;

-- CreateTable
CREATE TABLE "app_integrations" (
    "id" SERIAL NOT NULL,
    "application_id" INTEGER NOT NULL,
    "public_key" TEXT NOT NULL,
    "secret_encrypted" TEXT NOT NULL,
    "previous_secret_encrypted" TEXT,
    "previous_secret_expires_at" TIMESTAMP(3),
    "allowed_origins" TEXT[],
    "webhook_url" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_integrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_reporters" (
    "id" UUID NOT NULL,
    "application_id" INTEGER NOT NULL,
    "external_user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_reporters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_deliveries" (
    "id" BIGSERIAL NOT NULL,
    "application_id" INTEGER NOT NULL,
    "event" TEXT NOT NULL,
    "issue_report_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_status" TEXT,
    "next_attempt_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "app_integrations_application_id_key" ON "app_integrations"("application_id");

-- CreateIndex
CREATE UNIQUE INDEX "app_integrations_public_key_key" ON "app_integrations"("public_key");

-- CreateIndex
CREATE INDEX "external_reporters_application_id_idx" ON "external_reporters"("application_id");

-- CreateIndex
CREATE UNIQUE INDEX "external_reporters_application_id_external_user_id_key" ON "external_reporters"("application_id", "external_user_id");

-- CreateIndex
CREATE INDEX "webhook_deliveries_next_attempt_at_idx" ON "webhook_deliveries"("next_attempt_at");

-- CreateIndex
CREATE INDEX "webhook_deliveries_application_id_created_at_idx" ON "webhook_deliveries"("application_id", "created_at");

-- CreateIndex
CREATE INDEX "issue_reports_source_idx" ON "issue_reports"("source");

-- CreateIndex
CREATE INDEX "issue_reports_external_reporter_id_idx" ON "issue_reports"("external_reporter_id");

-- AddForeignKey
ALTER TABLE "app_integrations" ADD CONSTRAINT "app_integrations_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_reporters" ADD CONSTRAINT "external_reporters_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_reports" ADD CONSTRAINT "issue_reports_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_reports" ADD CONSTRAINT "issue_reports_external_reporter_id_fkey" FOREIGN KEY ("external_reporter_id") REFERENCES "external_reporters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_comments" ADD CONSTRAINT "issue_comments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_comments" ADD CONSTRAINT "issue_comments_external_reporter_id_fkey" FOREIGN KEY ("external_reporter_id") REFERENCES "external_reporters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
