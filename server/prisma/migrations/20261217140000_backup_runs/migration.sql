-- NFR-6 - the record of automatic backups and quarterly restore tests (domain/backup.ts).
-- No secrets: the error summary is scrubbed and truncated before it is stored.

-- CreateTable
CREATE TABLE "backup_runs" (
    "id" BIGSERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3) NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "size_bytes" BIGINT,
    "file_name" TEXT,
    "error_summary" TEXT,

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "backup_runs_kind_finished_at_idx" ON "backup_runs"("kind", "finished_at");
