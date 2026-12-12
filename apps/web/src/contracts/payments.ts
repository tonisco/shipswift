import { z } from "zod"

export const PAYMENT_PROVIDERS = ["stripe", "paystack", "flutterwave", "sandbox"] as const

export const PAYMENT_ATTEMPT_STATUSES = [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "expired",
  "cancelled",
] as const

export const REFUND_REQUEST_STATUSES = [
  "requested",
  "under_review",
  "pending_approval",
  "approved",
  "processing",
  "succeeded",
  "failed",
  "declined",
] as const

export const REFUND_TRANSACTION_STATUSES = ["pending", "succeeded", "failed"] as const

export const createCheckoutSchema = z.object({
  amountMinor: z
    .number()
    .int()
    .positive("Payment amount must be greater than zero.")
    .max(500_000_000)
    .optional(),
  portal: z.enum(["client", "admin"]).optional(),
})

export const reconcilePaymentSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .optional()
  .default({})

export const createRefundRequestSchema = z.object({
  invoiceId: z.string().uuid("Select an invoice."),
  paymentAttemptId: z.string().uuid().nullable().optional(),
  offlineSettlement: z.boolean().optional(),
  requestedAmountMinor: z
    .number()
    .int()
    .positive("Refund amount must be positive.")
    .max(500_000_000),
  reason: z.string().trim().min(5, "Explain why a refund is needed.").max(1500),
})

export const decideRefundSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("prepare"),
    approvedAmountMinor: z
      .number()
      .int()
      .positive("Approved refund amount must be positive.")
      .max(500_000_000),
    decisionNote: z.string().trim().min(3, "Provide preparation rationale.").max(1500),
  }),
  z.object({
    action: z.literal("approve"),
    decisionNote: z.string().trim().min(3, "Provide approval reason.").max(1500),
    expectedApprovedAmountMinor: z.number().int().positive().max(500_000_000).optional(),
  }),
  z.object({
    action: z.literal("decline"),
    decisionNote: z.string().trim().min(3, "Provide decline reason.").max(1500),
  }),
  z.object({
    action: z.literal("reconcile"),
    providerRefundId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,180}$/)
      .optional(),
    decisionNote: z.string().trim().max(1500).optional(),
  }),
])
