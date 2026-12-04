-- CreateEnum
CREATE TYPE "LossApprovalStatus" AS ENUM ('not_required', 'pending', 'approved', 'rejected');

-- AlterTable
ALTER TABLE "quote_versions"
ADD COLUMN "loss_approval_status" "LossApprovalStatus" NOT NULL DEFAULT 'not_required',
ADD COLUMN "loss_approval_reason" TEXT,
ADD COLUMN "loss_approved_by_id" TEXT,
ADD COLUMN "loss_approved_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "account_deletion_requests"
ADD COLUMN "handled_by_id" TEXT,
ADD COLUMN "resolution_notes" TEXT;

-- CreateTable
CREATE TABLE "email_suppressions" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "provider" TEXT,
    "source_event_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_suppressions_email_key" ON "email_suppressions"("email");

-- AddForeignKey
ALTER TABLE "account_deletion_requests" ADD CONSTRAINT "account_deletion_requests_handled_by_id_fkey" FOREIGN KEY ("handled_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_versions" ADD CONSTRAINT "quote_versions_loss_approved_by_id_fkey" FOREIGN KEY ("loss_approved_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
