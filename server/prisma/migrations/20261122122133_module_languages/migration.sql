-- CreateTable
CREATE TABLE "module_languages" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "native_name" TEXT NOT NULL,
    "reviewed" BOOLEAN NOT NULL DEFAULT false,
    "strings" JSONB NOT NULL DEFAULT '{}',
    "ethiopic_months" JSONB,
    "ethiopic_months_reviewed" BOOLEAN NOT NULL DEFAULT false,
    "rtl" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "module_languages_pkey" PRIMARY KEY ("code")
);
