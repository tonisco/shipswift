-- CreateEnum
CREATE TYPE "QuoteRequestStatus" AS ENUM ('draft', 'submitted', 'in_review', 'quoted', 'accepted', 'expired', 'cancelled');

-- CreateEnum
CREATE TYPE "QuoteVersionStatus" AS ENUM ('draft', 'issued', 'superseded', 'accepted', 'expired');

-- CreateEnum
CREATE TYPE "QuoteChargeCategory" AS ENUM ('freight', 'handling', 'surcharge', 'additional');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('awaiting_carrier_confirmation', 'confirmed', 'rejected', 'cancelled');

-- CreateTable
CREATE TABLE "quote_requests" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "company_id" UUID,
    "created_by_id" TEXT,
    "guest_name" TEXT,
    "guest_email" TEXT,
    "guest_company_name" TEXT,
    "claim_token_hash" TEXT,
    "claim_token_expires_at" TIMESTAMP(3),
    "claimed_at" TIMESTAMP(3),
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "preferred_date" TIMESTAMP(3),
    "status" "QuoteRequestStatus" NOT NULL DEFAULT 'draft',
    "submitted_at" TIMESTAMP(3),
    "accepted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quote_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cargo_items" (
    "id" UUID NOT NULL,
    "quote_request_id" UUID NOT NULL,
    "goods_description" TEXT NOT NULL,
    "package_count" INTEGER NOT NULL,
    "gross_weight_kg" DECIMAL(12,2) NOT NULL,
    "weight_unit" TEXT NOT NULL DEFAULT 'kg',
    "length_cm" DECIMAL(10,2) NOT NULL,
    "width_cm" DECIMAL(10,2) NOT NULL,
    "height_cm" DECIMAL(10,2) NOT NULL,
    "dimension_unit" TEXT NOT NULL DEFAULT 'cm',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cargo_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "route_legs" (
    "id" UUID NOT NULL,
    "quote_request_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "notes" TEXT,

    CONSTRAINT "route_legs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_versions" (
    "id" UUID NOT NULL,
    "quote_request_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "QuoteVersionStatus" NOT NULL DEFAULT 'draft',
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "total_amount_minor" INTEGER NOT NULL DEFAULT 0,
    "estimated_carrier_cost_minor" INTEGER NOT NULL DEFAULT 0,
    "customer_note" TEXT,
    "internal_note" TEXT,
    "valid_until" TIMESTAMP(3) NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "issued_by_id" TEXT,
    "issued_at" TIMESTAMP(3),
    "superseded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quote_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_charge_lines" (
    "id" UUID NOT NULL,
    "quote_version_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "category" "QuoteChargeCategory" NOT NULL DEFAULT 'freight',
    "amount_minor" INTEGER NOT NULL,
    "estimated_cost_minor" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_charge_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_acceptances" (
    "id" UUID NOT NULL,
    "quote_request_id" UUID NOT NULL,
    "quote_version_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "accepted_by_id" TEXT NOT NULL,
    "accepted_total_minor" INTEGER NOT NULL,
    "accepted_estimated_cost_minor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "quote_request_id" UUID NOT NULL,
    "quote_acceptance_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'awaiting_carrier_confirmation',
    "service" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "agreed_selling_minor" INTEGER NOT NULL,
    "estimated_cost_minor" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "quote_requests_reference_key" ON "quote_requests"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "quote_requests_claim_token_hash_key" ON "quote_requests"("claim_token_hash");

-- CreateIndex
CREATE INDEX "quote_requests_company_id_status_created_at_idx" ON "quote_requests"("company_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "quote_requests_status_created_at_idx" ON "quote_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "cargo_items_quote_request_id_idx" ON "cargo_items"("quote_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "route_legs_quote_request_id_sequence_key" ON "route_legs"("quote_request_id", "sequence");

-- CreateIndex
CREATE INDEX "quote_versions_quote_request_id_status_idx" ON "quote_versions"("quote_request_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "quote_versions_quote_request_id_version_number_key" ON "quote_versions"("quote_request_id", "version_number");

-- CreateIndex
CREATE INDEX "quote_charge_lines_quote_version_id_sort_order_idx" ON "quote_charge_lines"("quote_version_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "quote_acceptances_quote_request_id_key" ON "quote_acceptances"("quote_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "quote_acceptances_quote_version_id_key" ON "quote_acceptances"("quote_version_id");

-- CreateIndex
CREATE INDEX "quote_acceptances_company_id_accepted_at_idx" ON "quote_acceptances"("company_id", "accepted_at");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_reference_key" ON "bookings"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_quote_request_id_key" ON "bookings"("quote_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_quote_acceptance_id_key" ON "bookings"("quote_acceptance_id");

-- CreateIndex
CREATE INDEX "bookings_company_id_status_created_at_idx" ON "bookings"("company_id", "status", "created_at");

-- AddForeignKey
ALTER TABLE "quote_requests" ADD CONSTRAINT "quote_requests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_requests" ADD CONSTRAINT "quote_requests_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cargo_items" ADD CONSTRAINT "cargo_items_quote_request_id_fkey" FOREIGN KEY ("quote_request_id") REFERENCES "quote_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_legs" ADD CONSTRAINT "route_legs_quote_request_id_fkey" FOREIGN KEY ("quote_request_id") REFERENCES "quote_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_versions" ADD CONSTRAINT "quote_versions_quote_request_id_fkey" FOREIGN KEY ("quote_request_id") REFERENCES "quote_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_versions" ADD CONSTRAINT "quote_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_versions" ADD CONSTRAINT "quote_versions_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_charge_lines" ADD CONSTRAINT "quote_charge_lines_quote_version_id_fkey" FOREIGN KEY ("quote_version_id") REFERENCES "quote_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_acceptances" ADD CONSTRAINT "quote_acceptances_quote_request_id_fkey" FOREIGN KEY ("quote_request_id") REFERENCES "quote_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_acceptances" ADD CONSTRAINT "quote_acceptances_quote_version_id_fkey" FOREIGN KEY ("quote_version_id") REFERENCES "quote_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_acceptances" ADD CONSTRAINT "quote_acceptances_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_acceptances" ADD CONSTRAINT "quote_acceptances_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_quote_request_id_fkey" FOREIGN KEY ("quote_request_id") REFERENCES "quote_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_quote_acceptance_id_fkey" FOREIGN KEY ("quote_acceptance_id") REFERENCES "quote_acceptances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
