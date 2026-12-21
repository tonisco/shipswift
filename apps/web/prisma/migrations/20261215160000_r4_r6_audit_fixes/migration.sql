-- ReportExport pinned storage location for historical downloads across env/provider rotations
ALTER TABLE "report_exports"
  ADD COLUMN "storage_provider" TEXT,
  ADD COLUMN "storage_account_id" TEXT,
  ADD COLUMN "bucket" TEXT;

-- Scope webhook & payment event deduplication by provider account ID
ALTER TABLE "webhook_events"
  ADD COLUMN "provider_account_id" TEXT NOT NULL DEFAULT 'default';
DROP INDEX "webhook_events_provider_external_event_id_key";
CREATE UNIQUE INDEX "webhook_events_provider_account_event_key"
  ON "webhook_events"("provider", "provider_account_id", "external_event_id");

ALTER TABLE "payment_events"
  ADD COLUMN "provider_account_id" TEXT NOT NULL DEFAULT 'default';
DROP INDEX "payment_events_provider_external_event_id_key";
CREATE UNIQUE INDEX "payment_events_provider_account_event_key"
  ON "payment_events"("provider", "provider_account_id", "external_event_id");

-- Enforce RESTRICT delete semantics on immutable financial & claim records
ALTER TABLE "settlements" DROP CONSTRAINT "settlements_invoice_id_fkey";
ALTER TABLE "settlements"
  ADD CONSTRAINT "settlements_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "receipts" DROP CONSTRAINT "receipts_settlement_id_fkey";
ALTER TABLE "receipts"
  ADD CONSTRAINT "receipts_settlement_id_fkey"
  FOREIGN KEY ("settlement_id") REFERENCES "settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "receipts" DROP CONSTRAINT "receipts_invoice_id_fkey";
ALTER TABLE "receipts"
  ADD CONSTRAINT "receipts_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoice_disputes" DROP CONSTRAINT "invoice_disputes_invoice_id_fkey";
ALTER TABLE "invoice_disputes"
  ADD CONSTRAINT "invoice_disputes_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_attempts" DROP CONSTRAINT "payment_attempts_invoice_id_fkey";
ALTER TABLE "payment_attempts"
  ADD CONSTRAINT "payment_attempts_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "refund_requests" DROP CONSTRAINT "refund_requests_invoice_id_fkey";
ALTER TABLE "refund_requests"
  ADD CONSTRAINT "refund_requests_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "refund_transactions" DROP CONSTRAINT "refund_transactions_refund_request_id_fkey";
ALTER TABLE "refund_transactions"
  ADD CONSTRAINT "refund_transactions_refund_request_id_fkey"
  FOREIGN KEY ("refund_request_id") REFERENCES "refund_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "refund_transactions" DROP CONSTRAINT "refund_transactions_invoice_id_fkey";
ALTER TABLE "refund_transactions"
  ADD CONSTRAINT "refund_transactions_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "claims" DROP CONSTRAINT "claims_shipment_id_fkey";
ALTER TABLE "claims"
  ADD CONSTRAINT "claims_shipment_id_fkey"
  FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Claim settlement reference uniqueness (PostgreSQL treats multiple NULLs as distinct)
CREATE UNIQUE INDEX "claims_settlement_reference_key"
  ON "claims"("settlement_reference");

-- Support quote-version lookup by effective rate rule version
CREATE INDEX "quote_versions_rate_rule_version_id_idx"
  ON "quote_versions"("rate_rule_version_id");

-- Loss policy invariants: at most one active policy and company share strictly in (0, 100]
CREATE UNIQUE INDEX "loss_policies_single_active_idx"
  ON "loss_policies"("active")
  WHERE "active" = true;

ALTER TABLE "loss_policies"
  ADD CONSTRAINT "loss_policies_share_percent_check"
  CHECK ("company_share_percent" > 0 AND "company_share_percent" <= 100);
