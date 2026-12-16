import { z } from "zod"

import { SERVICE_MODES } from "./common"

export const QUOTE_REQUEST_STATUSES = [
  "draft",
  "submitted",
  "in_review",
  "quoted",
  "accepted",
  "expired",
  "cancelled",
] as const

export const QUOTE_VERSION_STATUSES = [
  "draft",
  "issued",
  "superseded",
  "accepted",
  "expired",
] as const

export const QUOTE_CHARGE_CATEGORIES = ["freight", "handling", "surcharge", "additional"] as const

export const cargoItemInputSchema = z.object({
  goodsDescription: z
    .string()
    .trim()
    .min(2, "Describe the cargo goods.")
    .max(200, "Keep goods description under 200 characters."),
  packageCount: z
    .number()
    .int("Package count must be a whole number.")
    .min(1, "Enter at least 1 package.")
    .max(99999),
  grossWeightKg: z.number().positive("Gross weight must be greater than 0 kg.").max(999999),
  lengthCm: z.number().positive("Length must be greater than 0 cm.").max(9999),
  widthCm: z.number().positive("Width must be greater than 0 cm.").max(9999),
  heightCm: z.number().positive("Height must be greater than 0 cm.").max(9999),
})

export const publicQuoteRequestSchema = z
  .object({
    guestName: z.string().trim().min(2, "Enter your name.").max(100),
    guestEmail: z.string().trim().email("Enter a valid work email address.").max(150),
    guestCompanyName: z.string().trim().min(2, "Enter your company name.").max(120),
    origin: z.string().trim().min(2, "Enter an origin city or port.").max(120),
    destination: z.string().trim().min(2, "Enter a destination city or port.").max(120),
    service: z.enum(SERVICE_MODES).default("Ocean freight"),
    preferredDate: z.string().trim().max(40).nullable().optional(),
    cargo: cargoItemInputSchema,
  })
  .refine((data) => data.origin.trim().toLowerCase() !== data.destination.trim().toLowerCase(), {
    message: "Choose a destination different from your origin.",
    path: ["destination"],
  })

export const claimGuestQuoteSchema = z.object({
  claimToken: z.string().trim().min(10, "Claim token is required.").max(200),
})

export const createQuoteRequestSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    origin: z.string().trim().min(2, "Enter an origin city or port.").max(120),
    destination: z.string().trim().min(2, "Enter a destination city or port.").max(120),
    service: z.enum(SERVICE_MODES).default("Ocean freight"),
    preferredDate: z.string().trim().max(40).nullable().optional(),
    submitImmediately: z.boolean().default(true),
    cargo: cargoItemInputSchema,
  })
  .refine((data) => data.origin.trim().toLowerCase() !== data.destination.trim().toLowerCase(), {
    message: "Choose a destination different from your origin.",
    path: ["destination"],
  })

export const updateQuoteDraftSchema = z
  .object({
    origin: z.string().trim().min(2).max(120).optional(),
    destination: z.string().trim().min(2).max(120).optional(),
    service: z.enum(SERVICE_MODES).optional(),
    preferredDate: z.string().trim().max(40).nullable().optional(),
    submit: z.boolean().optional(),
    cargo: cargoItemInputSchema.optional(),
  })
  .refine(
    (data) =>
      !data.origin ||
      !data.destination ||
      data.origin.trim().toLowerCase() !== data.destination.trim().toLowerCase(),
    {
      message: "Choose a destination different from your origin.",
      path: ["destination"],
    },
  )

export const quoteChargeLineInputSchema = z.object({
  label: z.string().trim().min(2, "Enter a charge description.").max(120),
  category: z.enum(QUOTE_CHARGE_CATEGORIES).default("freight"),
  amountMinor: z
    .number()
    .int("Charge amount must be integer minor units.")
    .min(0, "Charge amount cannot be negative.")
    .max(100_000_000),
  estimatedCostMinor: z
    .number()
    .int("Estimated carrier cost must be integer minor units.")
    .min(0, "Estimated carrier cost cannot be negative.")
    .max(100_000_000)
    .default(0),
})

export const createQuoteVersionSchema = z.object({
  rateRuleVersionId: z.string().uuid().optional(),
  currency: z
    .string()
    .trim()
    .length(3, "Use a 3-letter ISO currency code.")
    .transform((val) => val.toUpperCase())
    .default("USD"),
  validUntil: z.string().trim().min(8, "Select an offer expiry date."),
  customerNote: z.string().trim().max(1000).nullable().optional(),
  internalNote: z.string().trim().max(1000).nullable().optional(),
  chargeLines: z.array(quoteChargeLineInputSchema).min(1, "Add at least one charge line.").max(20),
})

export const updateQuoteVersionSchema = z.object({
  currency: z
    .string()
    .trim()
    .length(3, "Use a 3-letter ISO currency code.")
    .transform((val) => val.toUpperCase())
    .optional(),
  validUntil: z.string().trim().min(8).optional(),
  customerNote: z.string().trim().max(1000).nullable().optional(),
  internalNote: z.string().trim().max(1000).nullable().optional(),
  chargeLines: z.array(quoteChargeLineInputSchema).min(1).max(20).optional(),
})

export const acceptQuoteOfferSchema = z.object({
  versionId: z.string().uuid("Select a valid issued quote version."),
})

export const approveLossQuoteSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, "Enter a finance approval reason (at least 5 characters).")
    .max(500),
})

export type PublicQuoteRequestInput = z.infer<typeof publicQuoteRequestSchema>
export type CreateQuoteRequestInput = z.infer<typeof createQuoteRequestSchema>
export type UpdateQuoteDraftInput = z.infer<typeof updateQuoteDraftSchema>
export type CreateQuoteVersionInput = z.infer<typeof createQuoteVersionSchema>
export type UpdateQuoteVersionInput = z.infer<typeof updateQuoteVersionSchema>
export type QuoteChargeLineInput = z.infer<typeof quoteChargeLineInputSchema>
export type AcceptQuoteOfferInput = z.infer<typeof acceptQuoteOfferSchema>
export type ApproveLossQuoteInput = z.infer<typeof approveLossQuoteSchema>
