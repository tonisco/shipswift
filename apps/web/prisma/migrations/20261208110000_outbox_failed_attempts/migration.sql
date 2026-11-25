ALTER TABLE "outbox_events"
    ADD COLUMN "failed_attempts" INTEGER NOT NULL DEFAULT 0;

-- Legacy claims include lease renewals. A failed row establishes at least one handler failure.
UPDATE "outbox_events" SET "failed_attempts" = 1 WHERE "status" = 'failed';
