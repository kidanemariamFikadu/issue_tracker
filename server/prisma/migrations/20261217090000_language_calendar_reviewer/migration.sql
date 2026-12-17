-- FR-8.6: the reviewer and time of the month names are kept apart from those of the interface text.
ALTER TABLE "module_languages"
  ADD COLUMN "calendar_reviewed_by_id" TEXT,
  ADD COLUMN "calendar_reviewed_at" TIMESTAMP(3);
