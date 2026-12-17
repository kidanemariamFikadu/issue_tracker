-- FR-12.5 / FR-3.1: exactly one author column is set on an issue and on a comment, the staff
-- member (created_by) or the external reporter (external_reporter_id), never both and never
-- neither. The application has always written it that way; this makes the database refuse
-- anything else.
--
-- It does NOT repair data. If any existing row breaks the rule the migration stops with a
-- message naming how many, and nothing is changed: find those rows, decide who wrote each one,
-- fix them by hand, then run the migration again.
DO $$
DECLARE
  bad_issues   integer;
  bad_comments integer;
BEGIN
  SELECT count(*) INTO bad_issues FROM "issue_reports"
    WHERE ("created_by" IS NULL) = ("external_reporter_id" IS NULL);
  SELECT count(*) INTO bad_comments FROM "issue_comments"
    WHERE ("created_by" IS NULL) = ("external_reporter_id" IS NULL);

  IF bad_issues > 0 OR bad_comments > 0 THEN
    RAISE EXCEPTION
      'Cannot add the one-author rule: % issue(s) and % comment(s) have both or neither of created_by and external_reporter_id set. Fix them by hand (SELECT id FROM issue_reports WHERE (created_by IS NULL) = (external_reporter_id IS NULL); likewise issue_comments), then run the migration again.',
      bad_issues, bad_comments;
  END IF;
END $$;

ALTER TABLE "issue_reports"
  ADD CONSTRAINT "issue_reports_exactly_one_author"
  CHECK (("created_by" IS NULL) <> ("external_reporter_id" IS NULL));

ALTER TABLE "issue_comments"
  ADD CONSTRAINT "issue_comments_exactly_one_author"
  CHECK (("created_by" IS NULL) <> ("external_reporter_id" IS NULL));
