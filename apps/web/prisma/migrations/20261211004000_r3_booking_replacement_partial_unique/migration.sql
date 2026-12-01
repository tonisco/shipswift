-- DropIndex
DROP INDEX "bookings_quote_acceptance_id_key";

-- DropIndex
DROP INDEX "bookings_quote_request_id_key";

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "replaces_booking_id" UUID;

-- AlterTable
ALTER TABLE "cargo_invoices" ALTER COLUMN "shipment_id" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "bookings_replaces_booking_id_key" ON "bookings"("replaces_booking_id");

-- CreateIndex
CREATE INDEX "bookings_quote_request_id_idx" ON "bookings"("quote_request_id");

-- CreateIndex
CREATE INDEX "bookings_quote_acceptance_id_idx" ON "bookings"("quote_acceptance_id");

-- CreateIndex
CREATE UNIQUE INDEX "cargo_invoices_replaces_invoice_id_key" ON "cargo_invoices"("replaces_invoice_id");

-- CreateIndex
CREATE INDEX "cargo_invoices_booking_id_created_at_idx" ON "cargo_invoices"("booking_id", "created_at");

-- Partial unique indexes ensuring initial quote acceptance still creates strictly one primary booking
CREATE UNIQUE INDEX "bookings_primary_quote_request_key" ON "bookings"("quote_request_id") WHERE "replaces_booking_id" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "bookings_primary_quote_acceptance_key" ON "bookings"("quote_acceptance_id") WHERE "replaces_booking_id" IS NULL;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_replaces_booking_id_fkey" FOREIGN KEY ("replaces_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cargo_invoices" ADD CONSTRAINT "cargo_invoices_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
