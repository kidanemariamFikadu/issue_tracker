-- CreateEnum
CREATE TYPE "IncidentClass" AS ENUM ('service', 'security', 'field_safety');

-- CreateEnum
CREATE TYPE "IncidentSeverity" AS ENUM ('sev1', 'sev2', 'sev3', 'sev4');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('reported', 'acknowledged', 'investigating', 'contained', 'resolved', 'closed', 'rejected');

-- CreateEnum
CREATE TYPE "IncidentActionState" AS ENUM ('open', 'done', 'dropped');

-- CreateTable
CREATE TABLE "incident_types" (
    "id" SERIAL NOT NULL,
    "class" "IncidentClass" NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incident_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_counters" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "next_number" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "incident_counters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "class" "IncidentClass" NOT NULL,
    "type_id" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "severity" "IncidentSeverity" NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'reported',
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "detected_at" TIMESTAMP(3) NOT NULL,
    "acknowledged_at" TIMESTAMP(3),
    "contained_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "resolution_summary" TEXT,
    "reporter_id" UUID NOT NULL,
    "lead_id" UUID,
    "region" TEXT,
    "location" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "external_report_due_at" TIMESTAMP(3),
    "externally_reported_at" TIMESTAMP(3),
    "external_recipient" TEXT,
    "external_reference" TEXT,
    "external_reminder_sent_at" TIMESTAMP(3),
    "external_overdue_sent_at" TIMESTAMP(3),
    "people_purged_at" TIMESTAMP(3),
    "deleted_by" UUID,
    "delete_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_applications" (
    "incident_id" UUID NOT NULL,
    "application_id" INTEGER NOT NULL,

    CONSTRAINT "incident_applications_pkey" PRIMARY KEY ("incident_id","application_id")
);

-- CreateTable
CREATE TABLE "incident_participants" (
    "incident_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_participants_pkey" PRIMARY KEY ("incident_id","user_id")
);

-- CreateTable
CREATE TABLE "incident_issues" (
    "incident_id" UUID NOT NULL,
    "issue_report_id" UUID NOT NULL,

    CONSTRAINT "incident_issues_pkey" PRIMARY KEY ("incident_id","issue_report_id")
);

-- CreateTable
CREATE TABLE "incident_people" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_people_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_events" (
    "id" BIGSERIAL NOT NULL,
    "incident_id" UUID NOT NULL,
    "actor_id" UUID,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "from_value" TEXT,
    "to_value" TEXT,
    "happened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_reviews" (
    "incident_id" UUID NOT NULL,
    "what_happened" TEXT NOT NULL,
    "impact" TEXT NOT NULL,
    "root_cause" TEXT NOT NULL,
    "went_well" TEXT NOT NULL,
    "went_badly" TEXT NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incident_reviews_pkey" PRIMARY KEY ("incident_id")
);

-- CreateTable
CREATE TABLE "incident_actions" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "state" "IncidentActionState" NOT NULL DEFAULT 'open',
    "dropped_reason" TEXT,
    "issue_report_id" UUID,
    "done_at" TIMESTAMP(3),
    "overdue_notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incident_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_attachments" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "path" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_access_log" (
    "id" BIGSERIAL NOT NULL,
    "incident_id" UUID,
    "incident_number" TEXT,
    "user_id" UUID,
    "action" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_access_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_emails" (
    "id" BIGSERIAL NOT NULL,
    "incident_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "next_attempt_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "incident_types_class_name_key" ON "incident_types"("class", "name");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_number_key" ON "incidents"("number");

-- CreateIndex
CREATE INDEX "incidents_class_status_idx" ON "incidents"("class", "status");

-- CreateIndex
CREATE INDEX "incidents_reporter_id_idx" ON "incidents"("reporter_id");

-- CreateIndex
CREATE INDEX "incidents_lead_id_idx" ON "incidents"("lead_id");

-- CreateIndex
CREATE INDEX "incidents_created_at_idx" ON "incidents"("created_at");

-- CreateIndex
CREATE INDEX "incidents_deleted_at_idx" ON "incidents"("deleted_at");

-- CreateIndex
CREATE INDEX "incident_issues_issue_report_id_idx" ON "incident_issues"("issue_report_id");

-- CreateIndex
CREATE INDEX "incident_people_incident_id_idx" ON "incident_people"("incident_id");

-- CreateIndex
CREATE INDEX "incident_events_incident_id_happened_at_idx" ON "incident_events"("incident_id", "happened_at");

-- CreateIndex
CREATE INDEX "incident_actions_incident_id_idx" ON "incident_actions"("incident_id");

-- CreateIndex
CREATE INDEX "incident_actions_owner_id_state_idx" ON "incident_actions"("owner_id", "state");

-- CreateIndex
CREATE INDEX "incident_actions_state_due_date_idx" ON "incident_actions"("state", "due_date");

-- CreateIndex
CREATE INDEX "incident_attachments_incident_id_idx" ON "incident_attachments"("incident_id");

-- CreateIndex
CREATE INDEX "incident_access_log_incident_id_at_idx" ON "incident_access_log"("incident_id", "at");

-- CreateIndex
CREATE INDEX "incident_emails_next_attempt_at_idx" ON "incident_emails"("next_attempt_at");

-- CreateIndex
CREATE INDEX "incident_emails_incident_id_idx" ON "incident_emails"("incident_id");

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "incident_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_applications" ADD CONSTRAINT "incident_applications_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_applications" ADD CONSTRAINT "incident_applications_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_participants" ADD CONSTRAINT "incident_participants_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_participants" ADD CONSTRAINT "incident_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_issues" ADD CONSTRAINT "incident_issues_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_issues" ADD CONSTRAINT "incident_issues_issue_report_id_fkey" FOREIGN KEY ("issue_report_id") REFERENCES "issue_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_people" ADD CONSTRAINT "incident_people_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_events" ADD CONSTRAINT "incident_events_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_events" ADD CONSTRAINT "incident_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_reviews" ADD CONSTRAINT "incident_reviews_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_actions" ADD CONSTRAINT "incident_actions_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_actions" ADD CONSTRAINT "incident_actions_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_actions" ADD CONSTRAINT "incident_actions_issue_report_id_fkey" FOREIGN KEY ("issue_report_id") REFERENCES "issue_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_attachments" ADD CONSTRAINT "incident_attachments_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_emails" ADD CONSTRAINT "incident_emails_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_emails" ADD CONSTRAINT "incident_emails_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- FR-13.1 - the initial incident types. Admins add, rename and retire them.
INSERT INTO "incident_types" ("class", "name", "updated_at") VALUES
  ('service', 'Outage', CURRENT_TIMESTAMP),
  ('service', 'Degraded performance', CURRENT_TIMESTAMP),
  ('service', 'Data loss or corruption', CURRENT_TIMESTAMP),
  ('service', 'Failed release', CURRENT_TIMESTAMP),
  ('service', 'Third-party or integration failure', CURRENT_TIMESTAMP),
  ('security', 'Unauthorized access', CURRENT_TIMESTAMP),
  ('security', 'Account misuse or compromise', CURRENT_TIMESTAMP),
  ('security', 'Data exposure', CURRENT_TIMESTAMP),
  ('security', 'Lost or stolen device', CURRENT_TIMESTAMP),
  ('security', 'Malware or phishing', CURRENT_TIMESTAMP),
  ('field_safety', 'Injury or accident', CURRENT_TIMESTAMP),
  ('field_safety', 'Threat or violence', CURRENT_TIMESTAMP),
  ('field_safety', 'Fraud or theft', CURRENT_TIMESTAMP),
  ('field_safety', 'Property or equipment damage', CURRENT_TIMESTAMP),
  ('field_safety', 'Serious complaint from a farmer or partner', CURRENT_TIMESTAMP),
  ('field_safety', 'Near miss', CURRENT_TIMESTAMP);
