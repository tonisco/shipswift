-- CreateEnum
CREATE TYPE "CarrierStatus" AS ENUM ('active', 'paused');

-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('booked', 'awaiting_pickup', 'in_transit', 'customs_review', 'delivered', 'cancelled', 'rejected_at_intake');

-- CreateEnum
CREATE TYPE "ShipmentPartyRole" AS ENUM ('sender', 'recipient', 'payer');

-- CreateEnum
CREATE TYPE "PickupStatus" AS ENUM ('requested', 'scheduled', 'collected', 'missed', 'cancelled');

-- CreateEnum
CREATE TYPE "DeliveryCondition" AS ENUM ('received_in_good_condition', 'packaging_issue_noted', 'damage_reported', 'shortage_reported');

-- CreateEnum
CREATE TYPE "DeliveryOutcome" AS ENUM ('delivered', 'delivery_exception');

-- CreateEnum
CREATE TYPE "CargoInvoiceStatus" AS ENUM ('draft', 'submitted', 'accepted_at_intake', 'rejected_at_intake');

-- CreateEnum
CREATE TYPE "IntakeCondition" AS ENUM ('intact', 'damaged', 'shortage', 'discrepancy');

-- CreateEnum
CREATE TYPE "IntakeOutcome" AS ENUM ('accepted_at_intake', 'rejected_at_intake');

-- CreateEnum
CREATE TYPE "BookingChangeType" AS ENUM ('amendment', 'cancellation');

-- CreateEnum
CREATE TYPE "BookingChangeStatus" AS ENUM ('pending_review', 'approved', 'declined');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('in_app', 'email');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('pending', 'sent', 'failed');

-- CreateEnum
CREATE TYPE "ExceptionType" AS ENUM ('overdue_carrier_confirmation', 'missed_pickup', 'intake_rejection', 'delivery_exception', 'booking_change_pending');

-- CreateEnum
CREATE TYPE "ExceptionStatus" AS ENUM ('open', 'in_progress', 'resolved');

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "cancelled_at" TIMESTAMP(3),
ADD COLUMN     "carrier_id" UUID,
ADD COLUMN     "carrier_reference" TEXT,
ADD COLUMN     "collection_address_snapshot" JSONB,
ADD COLUMN     "confirmed_at" TIMESTAMP(3),
ADD COLUMN     "confirmed_by_id" TEXT,
ADD COLUMN     "contact_email" TEXT,
ADD COLUMN     "contact_name" TEXT,
ADD COLUMN     "contact_phone" TEXT,
ADD COLUMN     "delivery_address_snapshot" JSONB,
ADD COLUMN     "handling_instructions" TEXT,
ADD COLUMN     "preferred_collection_date" TIMESTAMP(3),
ADD COLUMN     "rejected_at" TIMESTAMP(3),
ADD COLUMN     "rejected_by_id" TEXT,
ADD COLUMN     "rejection_reason" TEXT;

-- CreateTable
CREATE TABLE "carriers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "contact_email" TEXT,
    "status" "CarrierStatus" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "carriers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "booking_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "carrier_id" UUID,
    "assigned_staff_id" TEXT,
    "status" "ShipmentStatus" NOT NULL DEFAULT 'booked',
    "service" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "estimated_arrival_at" TIMESTAMP(3),
    "next_milestone" TEXT,
    "collection_address_snapshot" JSONB,
    "delivery_address_snapshot" JSONB,
    "last_milestone_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_parties" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "role" "ShipmentPartyRole" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "assigned_by_id" TEXT,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipment_parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_events" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "status" "ShipmentStatus" NOT NULL,
    "title" TEXT NOT NULL,
    "location" TEXT,
    "notes" TEXT,
    "internal_note" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by_id" TEXT,
    "external_event_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pickups" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "shipment_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "scheduled_date" TIMESTAMP(3) NOT NULL,
    "window_label" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "address_snapshot" JSONB NOT NULL,
    "contact_name" TEXT NOT NULL,
    "contact_phone" TEXT,
    "instructions" TEXT,
    "status" "PickupStatus" NOT NULL DEFAULT 'requested',
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pickups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deliveries" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "received_by_name" TEXT NOT NULL,
    "delivered_at" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "condition" "DeliveryCondition" NOT NULL,
    "expected_packages" INTEGER NOT NULL,
    "observed_packages" INTEGER NOT NULL,
    "outcome" "DeliveryOutcome" NOT NULL,
    "evidence_notes" TEXT,
    "evidence_reference" TEXT,
    "recorded_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cargo_invoices" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "shipment_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "declared_carton_count" INTEGER NOT NULL,
    "goods_summary" TEXT NOT NULL,
    "declared_value_minor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "CargoInvoiceStatus" NOT NULL DEFAULT 'draft',
    "replaces_invoice_id" UUID,
    "submitted_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cargo_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intake_inspections" (
    "id" UUID NOT NULL,
    "cargo_invoice_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "expected_cartons" INTEGER NOT NULL,
    "observed_cartons" INTEGER NOT NULL,
    "condition" "IntakeCondition" NOT NULL,
    "outcome" "IntakeOutcome" NOT NULL,
    "reason" TEXT,
    "evidence_notes" TEXT,
    "held_cartons_action" TEXT,
    "inspector_id" TEXT NOT NULL,
    "inspected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intake_inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_change_requests" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "booking_id" UUID NOT NULL,
    "shipment_id" UUID,
    "company_id" UUID NOT NULL,
    "type" "BookingChangeType" NOT NULL,
    "status" "BookingChangeStatus" NOT NULL DEFAULT 'pending_review',
    "requested_pickup_date" TIMESTAMP(3),
    "requested_destination" TEXT,
    "reason" TEXT NOT NULL,
    "decision_reason" TEXT,
    "carrier_outcome" TEXT,
    "requested_by_id" TEXT NOT NULL,
    "decided_by_id" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "addresses" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "company_name" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "street_line1" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "postal_code" TEXT,
    "country" TEXT NOT NULL,
    "phone" TEXT,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "company_id" UUID,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT,
    "reference" TEXT,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'pending',
    "external_ref" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exception_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "booking_id" UUID,
    "shipment_id" UUID,
    "exception_type" "ExceptionType" NOT NULL,
    "active_dedupe_key" TEXT,
    "reason" TEXT NOT NULL,
    "status" "ExceptionStatus" NOT NULL DEFAULT 'open',
    "owner_staff_id" TEXT,
    "due_at" TIMESTAMP(3),
    "next_action" TEXT,
    "last_customer_update" TEXT,
    "resolved_by_id" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exception_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "carriers_status_service_idx" ON "carriers"("status", "service");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_reference_key" ON "shipments"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_booking_id_key" ON "shipments"("booking_id");

-- CreateIndex
CREATE INDEX "shipments_company_id_status_created_at_idx" ON "shipments"("company_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "shipments_status_created_at_idx" ON "shipments"("status", "created_at");

-- CreateIndex
CREATE INDEX "shipment_parties_company_id_active_idx" ON "shipment_parties"("company_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_parties_shipment_id_company_id_role_key" ON "shipment_parties"("shipment_id", "company_id", "role");

-- CreateIndex
CREATE INDEX "shipment_events_shipment_id_occurred_at_recorded_at_idx" ON "shipment_events"("shipment_id", "occurred_at", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_events_shipment_id_external_event_id_key" ON "shipment_events"("shipment_id", "external_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "pickups_reference_key" ON "pickups"("reference");

-- CreateIndex
CREATE INDEX "pickups_company_id_status_scheduled_date_idx" ON "pickups"("company_id", "status", "scheduled_date");

-- CreateIndex
CREATE INDEX "pickups_shipment_id_created_at_idx" ON "pickups"("shipment_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_shipment_id_key" ON "deliveries"("shipment_id");

-- CreateIndex
CREATE INDEX "deliveries_company_id_delivered_at_idx" ON "deliveries"("company_id", "delivered_at");

-- CreateIndex
CREATE UNIQUE INDEX "cargo_invoices_reference_key" ON "cargo_invoices"("reference");

-- CreateIndex
CREATE INDEX "cargo_invoices_shipment_id_created_at_idx" ON "cargo_invoices"("shipment_id", "created_at");

-- CreateIndex
CREATE INDEX "cargo_invoices_company_id_status_idx" ON "cargo_invoices"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "intake_inspections_cargo_invoice_id_key" ON "intake_inspections"("cargo_invoice_id");

-- CreateIndex
CREATE INDEX "intake_inspections_shipment_id_inspected_at_idx" ON "intake_inspections"("shipment_id", "inspected_at");

-- CreateIndex
CREATE UNIQUE INDEX "booking_change_requests_reference_key" ON "booking_change_requests"("reference");

-- CreateIndex
CREATE INDEX "booking_change_requests_company_id_status_created_at_idx" ON "booking_change_requests"("company_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "booking_change_requests_booking_id_status_idx" ON "booking_change_requests"("booking_id", "status");

-- CreateIndex
CREATE INDEX "addresses_company_id_deleted_at_created_at_idx" ON "addresses"("company_id", "deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_notification_id_idx" ON "notification_deliveries"("notification_id");

-- CreateIndex
CREATE UNIQUE INDEX "exception_items_active_dedupe_key_key" ON "exception_items"("active_dedupe_key");

-- CreateIndex
CREATE INDEX "exception_items_company_id_status_created_at_idx" ON "exception_items"("company_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "exception_items_status_due_at_idx" ON "exception_items"("status", "due_at");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_rejected_by_id_fkey" FOREIGN KEY ("rejected_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_assigned_staff_id_fkey" FOREIGN KEY ("assigned_staff_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_parties" ADD CONSTRAINT "shipment_parties_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_parties" ADD CONSTRAINT "shipment_parties_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pickups" ADD CONSTRAINT "pickups_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pickups" ADD CONSTRAINT "pickups_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pickups" ADD CONSTRAINT "pickups_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pickups" ADD CONSTRAINT "pickups_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cargo_invoices" ADD CONSTRAINT "cargo_invoices_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cargo_invoices" ADD CONSTRAINT "cargo_invoices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cargo_invoices" ADD CONSTRAINT "cargo_invoices_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cargo_invoices" ADD CONSTRAINT "cargo_invoices_replaces_invoice_id_fkey" FOREIGN KEY ("replaces_invoice_id") REFERENCES "cargo_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intake_inspections" ADD CONSTRAINT "intake_inspections_cargo_invoice_id_fkey" FOREIGN KEY ("cargo_invoice_id") REFERENCES "cargo_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intake_inspections" ADD CONSTRAINT "intake_inspections_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intake_inspections" ADD CONSTRAINT "intake_inspections_inspector_id_fkey" FOREIGN KEY ("inspector_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_change_requests" ADD CONSTRAINT "booking_change_requests_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_change_requests" ADD CONSTRAINT "booking_change_requests_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_change_requests" ADD CONSTRAINT "booking_change_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_change_requests" ADD CONSTRAINT "booking_change_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_change_requests" ADD CONSTRAINT "booking_change_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_items" ADD CONSTRAINT "exception_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_items" ADD CONSTRAINT "exception_items_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_items" ADD CONSTRAINT "exception_items_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_items" ADD CONSTRAINT "exception_items_owner_staff_id_fkey" FOREIGN KEY ("owner_staff_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_items" ADD CONSTRAINT "exception_items_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
