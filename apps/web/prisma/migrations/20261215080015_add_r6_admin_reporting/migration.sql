-- CreateEnum
CREATE TYPE "RateRuleStatus" AS ENUM ('draft', 'active', 'paused', 'archived');

-- CreateEnum
CREATE TYPE "RateRuleVersionStatus" AS ENUM ('draft', 'active', 'superseded', 'archived');

-- CreateEnum
CREATE TYPE "ServiceAreaStatus" AS ENUM ('active', 'paused', 'archived');

-- CreateEnum
CREATE TYPE "NotificationTemplateStatus" AS ENUM ('active', 'paused', 'archived');

-- CreateEnum
CREATE TYPE "TemplateVersionStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "IntegrationHealthStatus" AS ENUM ('healthy', 'degraded', 'unconfigured', 'paused');

-- CreateEnum
CREATE TYPE "ReportType" AS ENUM ('operations', 'finance');

-- CreateEnum
CREATE TYPE "ReportExportStatus" AS ENUM ('pending', 'processing', 'completed', 'failed', 'expired');

-- CreateTable
CREATE TABLE "rate_rules" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "origin_zone" TEXT NOT NULL,
    "destination_zone" TEXT NOT NULL,
    "carrier_id" UUID,
    "status" "RateRuleStatus" NOT NULL DEFAULT 'draft',
    "active_version_number" INTEGER,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rate_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_rule_versions" (
    "id" UUID NOT NULL,
    "rate_rule_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "RateRuleVersionStatus" NOT NULL DEFAULT 'draft',
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "base_charge_minor" INTEGER NOT NULL,
    "per_kg_minor" INTEGER NOT NULL,
    "min_charge_minor" INTEGER NOT NULL DEFAULT 0,
    "fuel_surcharge_bps" INTEGER NOT NULL DEFAULT 0,
    "estimated_margin_bps" INTEGER NOT NULL DEFAULT 1500,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "notes" TEXT,
    "created_by_id" TEXT NOT NULL,
    "published_by_id" TEXT,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rate_rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_areas" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "origin_country" TEXT NOT NULL,
    "origin_city" TEXT,
    "destination_country" TEXT NOT NULL,
    "destination_city" TEXT,
    "service" TEXT NOT NULL,
    "carrier_id" UUID,
    "lead_time_min_days" INTEGER NOT NULL,
    "lead_time_max_days" INTEGER NOT NULL,
    "status" "ServiceAreaStatus" NOT NULL DEFAULT 'active',
    "notes" TEXT,
    "created_by_id" TEXT NOT NULL,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" UUID NOT NULL,
    "template_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'email',
    "description" TEXT,
    "status" "NotificationTemplateStatus" NOT NULL DEFAULT 'active',
    "active_version_number" INTEGER NOT NULL DEFAULT 1,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_versions" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "TemplateVersionStatus" NOT NULL DEFAULT 'draft',
    "subject_template" TEXT NOT NULL,
    "body_template" TEXT NOT NULL,
    "variables" JSONB NOT NULL,
    "change_note" TEXT,
    "created_by_id" TEXT NOT NULL,
    "published_by_id" TEXT,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_connections" (
    "id" UUID NOT NULL,
    "provider_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "health_status" "IntegrationHealthStatus" NOT NULL DEFAULT 'unconfigured',
    "endpoint_summary" TEXT,
    "last_checked_at" TIMESTAMP(3),
    "last_event_at" TIMESTAMP(3),
    "last_error_summary" TEXT,
    "metadata" JSONB,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_exports" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "report_type" "ReportType" NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'csv',
    "status" "ReportExportStatus" NOT NULL DEFAULT 'pending',
    "requested_by_id" TEXT NOT NULL,
    "company_id" UUID,
    "filters" JSONB NOT NULL,
    "storage_key" TEXT,
    "file_name" TEXT,
    "content_type" TEXT NOT NULL DEFAULT 'text/csv',
    "byte_size" INTEGER,
    "sha256" TEXT,
    "row_count" INTEGER,
    "error_message" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "report_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rate_rules_code_key" ON "rate_rules"("code");

-- CreateIndex
CREATE INDEX "rate_rules_service_origin_zone_destination_zone_status_idx" ON "rate_rules"("service", "origin_zone", "destination_zone", "status");

-- CreateIndex
CREATE INDEX "rate_rules_carrier_id_status_idx" ON "rate_rules"("carrier_id", "status");

-- CreateIndex
CREATE INDEX "rate_rule_versions_rate_rule_id_status_effective_from_idx" ON "rate_rule_versions"("rate_rule_id", "status", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "rate_rule_versions_rate_rule_id_version_number_key" ON "rate_rule_versions"("rate_rule_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "service_areas_code_key" ON "service_areas"("code");

-- CreateIndex
CREATE INDEX "service_areas_service_origin_country_destination_country_st_idx" ON "service_areas"("service", "origin_country", "destination_country", "status");

-- CreateIndex
CREATE INDEX "service_areas_carrier_id_status_idx" ON "service_areas"("carrier_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_template_key_key" ON "notification_templates"("template_key");

-- CreateIndex
CREATE INDEX "notification_templates_status_channel_idx" ON "notification_templates"("status", "channel");

-- CreateIndex
CREATE INDEX "template_versions_template_id_status_idx" ON "template_versions"("template_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "template_versions_template_id_version_number_key" ON "template_versions"("template_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "integration_connections_provider_key_key" ON "integration_connections"("provider_key");

-- CreateIndex
CREATE INDEX "integration_connections_category_health_status_idx" ON "integration_connections"("category", "health_status");

-- CreateIndex
CREATE UNIQUE INDEX "report_exports_reference_key" ON "report_exports"("reference");

-- CreateIndex
CREATE INDEX "report_exports_requested_by_id_created_at_idx" ON "report_exports"("requested_by_id", "created_at");

-- CreateIndex
CREATE INDEX "report_exports_report_type_status_expires_at_idx" ON "report_exports"("report_type", "status", "expires_at");

-- AddForeignKey
ALTER TABLE "rate_rules" ADD CONSTRAINT "rate_rules_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_rules" ADD CONSTRAINT "rate_rules_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_rule_versions" ADD CONSTRAINT "rate_rule_versions_rate_rule_id_fkey" FOREIGN KEY ("rate_rule_id") REFERENCES "rate_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_rule_versions" ADD CONSTRAINT "rate_rule_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_rule_versions" ADD CONSTRAINT "rate_rule_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_areas" ADD CONSTRAINT "service_areas_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_areas" ADD CONSTRAINT "service_areas_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_areas" ADD CONSTRAINT "service_areas_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_versions" ADD CONSTRAINT "template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "notification_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_versions" ADD CONSTRAINT "template_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_versions" ADD CONSTRAINT "template_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
