import { z } from "zod"

export const INVOICE_STATUSES = ["draft", "issued", "partially_paid", "paid", "void"] as const

export const INVOICE_LINE_KINDS = [
  "customer_charge",
  "carrier_cost",
  "surcharge",
  "credit",
] as const

export const MANUAL_SETTLEMENT_METHODS = [
  "bank_transfer",
  "wire",
  "cheque",
  "manual_verified",
  "card",
] as const

export const SETTLEMENT_METHODS = [...MANUAL_SETTLEMENT_METHODS, "online_checkout"] as const

export const SUPPORT_TICKET_STATUSES = [
  "open",
  "in_progress",
  "waiting_on_customer",
  "resolved",
] as const

export const CLAIM_TYPES = [
  "delivery_delay",
  "damaged_cargo",
  "missing_cargo",
  "billing_concern",
  "other",
] as const

export const CLAIM_STATUSES = [
  "open",
  "under_review",
  "more_info_needed",
  "assessment_pending_approval",
  "approved",
  "declined",
  "settled",
] as const

export const CLAIM_INTAKE_ELIGIBILITIES = [
  "eligible",
  "ineligible_origin_intake",
  "manual_review",
] as const

export const INVOICE_DISPUTE_STATUSES = [
  "open",
  "under_review",
  "more_info_needed",
  "resolved_adjusted",
  "resolved_upheld",
] as const

export const invoiceLineInputSchema = z.object({
  kind: z.enum(INVOICE_LINE_KINDS).default("customer_charge"),
  description: z.string().trim().min(2).max(240),
  quantity: z.number().int().min(1).max(10_000).default(1),
  unitAmountMinor: z.number().int().min(0).max(500_000_000),
  evidenceNote: z.string().trim().max(500).nullable().optional(),
  evidenceDocumentId: z.string().uuid().nullable().optional(),
})

export const createInvoiceSchema = z.object({
  companyId: z.string().uuid(),
  shipmentId: z.string().uuid().nullable().optional(),
  bookingId: z.string().uuid().nullable().optional(),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((v) => v.toUpperCase())
    .default("USD"),
  dueDate: z.string().trim().min(8).max(40),
  notes: z.string().trim().max(1000).nullable().optional(),
  estimatedCarrierCostMinor: z.number().int().nonnegative().optional(),
  lines: z.array(invoiceLineInputSchema).min(1, "Add at least one invoice line.").max(50),
})

export const updateInvoiceSchema = z.object({
  dueDate: z.string().trim().min(8).max(40).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((v) => v.toUpperCase())
    .optional(),
  lines: z.array(invoiceLineInputSchema).min(1).max(50).optional(),
  addCarrierCostLines: z.array(invoiceLineInputSchema).min(1).max(25).optional(),
  proposeAdjustmentLine: invoiceLineInputSchema.optional(),
  approveAdjustmentLineId: z.string().uuid().optional(),
  customerApproveAdjustment: z.boolean().optional(),
})

export const recordSettlementSchema = z
  .object({
    amountMinor: z.number().int().positive("Settlement amount must be positive."),
    method: z.enum(MANUAL_SETTLEMENT_METHODS),
    externalReference: z.string().trim().min(2, "Enter external settlement reference.").max(120),
    settledAt: z.string().trim().max(40).optional(),
    evidenceNotes: z.string().trim().max(1000).nullable().optional(),
    evidenceDocumentId: z.string().uuid().nullable().optional(),
  })
  .superRefine((data, ctx) => {
    const hasNotes = typeof data.evidenceNotes === "string" && data.evidenceNotes.trim().length >= 2
    const hasDoc = typeof data.evidenceDocumentId === "string" && data.evidenceDocumentId.length > 0
    if (!hasNotes && !hasDoc) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["evidenceNotes"],
        message:
          "Provide verification notes (at least 2 characters) or attach an evidence document.",
      })
    }
  })

export const createSupportTicketSchema = z.object({
  companyId: z.string().uuid().optional(),
  shipmentId: z.string().uuid().nullable().optional(),
  invoiceId: z.string().uuid().nullable().optional(),
  subject: z.string().trim().min(3, "Enter a ticket subject.").max(180),
  message: z.string().trim().min(2, "Enter your message.").max(2000),
})

export const createSupportMessageSchema = z.object({
  body: z.string().trim().min(1, "Enter a message.").max(2000),
  isInternal: z.boolean().optional().default(false),
})

export const updateSupportTicketSchema = z.object({
  status: z.enum(SUPPORT_TICKET_STATUSES).optional(),
  assignedStaffId: z.string().min(1).max(120).nullable().optional(),
})

export const createClaimSchema = z.object({
  companyId: z.string().uuid().optional(),
  shipmentId: z.string().uuid("Select a shipment."),
  claimType: z.enum(CLAIM_TYPES),
  subject: z.string().trim().min(3, "Enter a claim subject.").max(180),
  description: z.string().trim().min(5, "Describe what happened.").max(2500),
  claimedLossMinor: z.number().int().nonnegative().default(0),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((v) => v.toUpperCase())
    .default("USD"),
})

export const createClaimMessageSchema = z.object({
  body: z.string().trim().min(1, "Enter a message.").max(2000),
  isInternal: z.boolean().optional().default(false),
})

export const decideClaimSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("operational_review"),
    status: z.enum(["under_review", "more_info_needed"]),
    note: z.string().trim().min(2).max(1500),
  }),
  z.object({
    action: z.literal("prepare_assessment"),
    claimedLossMinor: z.number().int().nonnegative(),
    documentedRecoveryMinor: z.number().int().nonnegative(),
    assessmentReason: z.string().trim().min(3).max(1500),
  }),
  z.object({
    action: z.literal("approve"),
    decisionReason: z.string().trim().min(3).max(1500),
  }),
  z.object({
    action: z.literal("decline"),
    decisionReason: z.string().trim().min(3).max(1500),
  }),
  z.object({
    action: z.literal("settle"),
    settlementReference: z.string().trim().min(2).max(120),
    settledMinor: z.number().int().positive("Settled payout must be positive."),
    decisionReason: z.string().trim().min(3).max(1500).optional(),
  }),
])

export const createLossPolicySchema = z.object({
  companySharePercent: z
    .number()
    .gt(0, "Company share percentage must be greater than 0.")
    .lte(100, "Company share percentage cannot exceed 100."),
  termsSummary: z.string().trim().min(5).max(500),
})

export const createInvoiceDisputeSchema = z.object({
  invoiceId: z.string().uuid("Select an invoice."),
  questionedAmountMinor: z.number().int().positive("Enter a positive questioned amount."),
  reason: z.string().trim().min(5, "Describe the billing concern.").max(2000),
})

export const decideInvoiceDisputeSchema = z.object({
  status: z.enum(INVOICE_DISPUTE_STATUSES),
  decisionNote: z.string().trim().min(2).max(1500),
  adjustmentMinor: z.number().int().nonnegative().optional(),
  approveAdjustment: z.boolean().optional().default(false),
})
