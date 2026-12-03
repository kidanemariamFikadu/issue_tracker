-- FR-13.20 (PRD v1.8, GAP-21) - external reporting is recorded per audience:
-- the national cyber security authority, affected partners and affected
-- individuals. The duty (due date and reminder stamps) stays on "incidents";
-- each settled audience is one row here.

-- CreateEnum
CREATE TYPE "ExternalAudience" AS ENUM ('authority', 'partners', 'individuals');

-- CreateEnum
CREATE TYPE "ExternalOutcome" AS ENUM ('told', 'none_affected');

-- CreateTable
CREATE TABLE "incident_external_notices" (
    "incident_id" UUID NOT NULL,
    "audience" "ExternalAudience" NOT NULL,
    "outcome" "ExternalOutcome" NOT NULL,
    "told_at" TIMESTAMP(3),
    "recipient" TEXT,
    "reference" TEXT,
    "none_reason" TEXT,
    "settled_at" TIMESTAMP(3) NOT NULL,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incident_external_notices_pkey" PRIMARY KEY ("incident_id","audience"),
    -- Told: when, to whom and under what reference, and settled when told.
    CONSTRAINT "incident_external_notices_told_check" CHECK (
        "outcome" <> 'told'
        OR ("told_at" IS NOT NULL AND "recipient" IS NOT NULL AND "reference" IS NOT NULL
            AND "settled_at" = "told_at" AND "none_reason" IS NULL)
    ),
    -- None affected: never the authority, always with a reason.
    CONSTRAINT "incident_external_notices_none_check" CHECK (
        "outcome" <> 'none_affected'
        OR ("audience" <> 'authority' AND "none_reason" IS NOT NULL
            AND "told_at" IS NULL AND "recipient" IS NULL AND "reference" IS NULL)
    )
);

-- AddForeignKey
ALTER TABLE "incident_external_notices" ADD CONSTRAINT "incident_external_notices_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_external_notices" ADD CONSTRAINT "incident_external_notices_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Carry every existing single external report over as the authority's notice.
-- The recorder is the person behind the latest "external_report" timeline
-- entry, where there is one. Partners and individuals start outstanding.
INSERT INTO "incident_external_notices"
    ("incident_id", "audience", "outcome", "told_at", "recipient", "reference",
     "settled_at", "recorded_by_id", "created_at", "updated_at")
SELECT
    i."id",
    'authority',
    'told',
    i."externally_reported_at",
    COALESCE(NULLIF(i."external_recipient", ''), 'Not recorded'),
    COALESCE(NULLIF(i."external_reference", ''), 'Not recorded'),
    i."externally_reported_at",
    (SELECT e."actor_id" FROM "incident_events" e
      WHERE e."incident_id" = i."id" AND e."kind" = 'external_report'
      ORDER BY e."happened_at" DESC, e."id" DESC LIMIT 1),
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "incidents" i
WHERE i."externally_reported_at" IS NOT NULL;

-- The single-report columns are now held, without loss, in the rows above.
ALTER TABLE "incidents" DROP COLUMN "external_recipient",
DROP COLUMN "external_reference",
DROP COLUMN "externally_reported_at";
