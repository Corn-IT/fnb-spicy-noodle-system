-- CreateTable
CREATE TABLE "error_issues" (
    "id" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "source" VARCHAR(24) NOT NULL,
    "severity" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'OPEN',
    "status_code" INTEGER,
    "error_code" VARCHAR(64),
    "method" VARCHAR(16),
    "route" VARCHAR(255) NOT NULL,
    "handler" VARCHAR(128),
    "title" VARCHAR(300) NOT NULL,
    "sample_message" TEXT NOT NULL,
    "occurrence_count" INTEGER NOT NULL DEFAULT 1,
    "affected_actor_count" INTEGER NOT NULL DEFAULT 1,
    "affected_actor_keys" JSONB NOT NULL DEFAULT '[]',
    "first_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),
    "resolved_by_id" INTEGER,
    "resolved_note" VARCHAR(500),
    "last_event_id" UUID,

    CONSTRAINT "error_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "error_events" (
    "id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "request_id" VARCHAR(64),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status_code" INTEGER,
    "error_code" VARCHAR(64),
    "prisma_code" VARCHAR(32),
    "error_name" VARCHAR(128),
    "error_message" TEXT NOT NULL,
    "stack_trace" TEXT,
    "component_stack" TEXT,
    "method" VARCHAR(16),
    "path" VARCHAR(512),
    "route" VARCHAR(255),
    "handler" VARCHAR(128),
    "request_context" JSONB,
    "breadcrumbs" JSONB,
    "actor_type" VARCHAR(16) NOT NULL DEFAULT 'ANONYMOUS',
    "actor_user_id" INTEGER,
    "actor_username" VARCHAR(64),
    "actor_role" VARCHAR(64),
    "qr_table_name" VARCHAR(64),
    "client_ip" VARCHAR(64),
    "user_agent" VARCHAR(512),
    "browser" VARCHAR(64),
    "device_type" VARCHAR(32),
    "build_version" VARCHAR(128),
    "page_url" VARCHAR(512),
    "user_note" VARCHAR(500),
    "user_note_at" TIMESTAMPTZ(6),
    "user_note_by" VARCHAR(64),

    CONSTRAINT "error_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "error_issues_fingerprint_key" ON "error_issues"("fingerprint");

-- CreateIndex
CREATE INDEX "idx_error_issues_status_last_seen" ON "error_issues"("status", "last_seen_at" DESC);

-- CreateIndex
CREATE INDEX "idx_error_issues_source_status_last_seen" ON "error_issues"("source", "status", "last_seen_at" DESC);

-- CreateIndex
CREATE INDEX "idx_error_issues_last_seen" ON "error_issues"("last_seen_at");

-- CreateIndex
CREATE INDEX "idx_error_events_issue_occurred" ON "error_events"("issue_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "idx_error_events_request_id" ON "error_events"("request_id");

-- CreateIndex
CREATE INDEX "idx_error_events_occurred_at" ON "error_events"("occurred_at");

-- AddForeignKey
ALTER TABLE "error_events" ADD CONSTRAINT "error_events_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "error_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CheckConstraints
ALTER TABLE "error_issues" ADD CONSTRAINT "chk_error_issues_source" CHECK ("source" IN ('API', 'WEB_STAFF', 'WEB_QR', 'PROCESS'));
ALTER TABLE "error_issues" ADD CONSTRAINT "chk_error_issues_severity" CHECK ("severity" IN ('FATAL', 'ERROR', 'WARNING'));
ALTER TABLE "error_issues" ADD CONSTRAINT "chk_error_issues_status" CHECK ("status" IN ('OPEN', 'RESOLVED', 'IGNORED'));
ALTER TABLE "error_events" ADD CONSTRAINT "chk_error_events_actor_type" CHECK ("actor_type" IN ('STAFF', 'QR_GUEST', 'ANONYMOUS', 'SYSTEM'));
