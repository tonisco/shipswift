import { z } from "zod"

import { SERVICE_MODES } from "./common"

export const RATE_RULE_STATUSES = ["draft", "active", "paused", "archived"] as const
export const RATE_RULE_VERSION_STATUSES = ["draft", "active", "superseded", "archived"] as const
export const SERVICE_AREA_STATUSES = ["active", "paused", "archived"] as const
export const NOTIFICATION_TEMPLATE_STATUSES = ["active", "paused", "archived"] as const
export const TEMPLATE_VERSION_STATUSES = ["draft", "published", "archived"] as const
export const INTEGRATION_HEALTH_STATUSES = [
  "healthy",
  "degraded",
  "unconfigured",
  "paused",
] as const
export const REPORT_TYPES = ["operations", "finance"] as const
export const REPORT_EXPORT_STATUSES = [
  "pending",
  "processing",
  "completed",
  "failed",
  "expired",
] as const

const FORBIDDEN_SECRET_KEY_REGEX =
  /(secret|password|passwd|token|api[-_]?key|private[-_]?key|client[-_]?secret|webhook[-_]?hash|access[-_]?key|credential|auth[-_]?header)/i

export function hasForbiddenSecretKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenSecretKey(item))
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      if (FORBIDDEN_SECRET_KEY_REGEX.test(key) || hasForbiddenSecretKey(nested)) {
        return true
      }
    }
  }
  return false
}

export const safeNonSecretMetadataSchema = z
  .record(z.string().min(1).max(80), z.unknown())
  .refine((val) => !hasForbiddenSecretKey(val), {
    message: "Credentials, API keys, tokens, and secrets cannot be stored in admin configuration.",
  })

const codeString = z
  .string()
  .trim()
  .min(3)
  .max(48)
  .regex(/^[A-Z0-9][A-Z0-9_-]*$/i, "Use letters, digits, hyphens, or underscores.")
  .transform((value) => value.toUpperCase())

const rateRuleVersionInputSchema = z
  .object({
    currency: z
      .string()
      .trim()
      .length(3, "Currency must be a 3-letter ISO code.")
      .transform((value) => value.toUpperCase()),
    baseChargeMinor: z.number().int().min(0).max(100_000_000),
    perKgMinor: z.number().int().min(0).max(10_000_000),
    minChargeMinor: z.number().int().min(0).max(100_000_000).default(0),
    fuelSurchargeBps: z.number().int().min(0).max(10_000).default(0),
    estimatedMarginBps: z.number().int().min(0).max(9_000).default(1500),
    effectiveFrom: z.string().datetime({ offset: true }),
    effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine(
    (data) =>
      !data.effectiveTo ||
      new Date(data.effectiveTo).getTime() > new Date(data.effectiveFrom).getTime(),
    {
      message: "effectiveTo must be after effectiveFrom.",
      path: ["effectiveTo"],
    },
  )

export const createRateRuleSchema = z.object({
  code: codeString,
  name: z.string().trim().min(3).max(120),
  service: z.enum(SERVICE_MODES),
  originZone: z.string().trim().min(2).max(120),
  destinationZone: z.string().trim().min(2).max(120),
  carrierId: z.string().uuid().nullable().optional(),
  activateImmediately: z.boolean().default(true),
  version: rateRuleVersionInputSchema,
})

export const updateRateRuleSchema = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    status: z.enum(RATE_RULE_STATUSES).optional(),
    publishVersionNumber: z.number().int().min(1).max(1000).optional(),
    activateNewVersion: z.boolean().default(true),
    newVersion: rateRuleVersionInputSchema.optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.status !== undefined ||
      data.publishVersionNumber !== undefined ||
      data.newVersion !== undefined,
    { message: "Provide at least one rate rule update field." },
  )

export const previewRateRuleSchema = z.object({
  service: z.enum(SERVICE_MODES),
  originZone: z.string().trim().min(2).max(120),
  destinationZone: z.string().trim().min(2).max(120),
  chargeableWeightKg: z.number().positive().max(1_000_000),
  carrierId: z.string().uuid().nullable().optional(),
  asOf: z.string().datetime({ offset: true }).optional(),
})

export const createServiceAreaSchema = z
  .object({
    code: codeString,
    name: z.string().trim().min(3).max(120),
    originCountry: z.string().trim().min(2).max(100),
    originCity: z.string().trim().max(100).nullable().optional(),
    destinationCountry: z.string().trim().min(2).max(100),
    destinationCity: z.string().trim().max(100).nullable().optional(),
    service: z.enum(SERVICE_MODES),
    carrierId: z.string().uuid().nullable().optional(),
    leadTimeMinDays: z.number().int().min(1).max(365),
    leadTimeMaxDays: z.number().int().min(1).max(365),
    status: z.enum(SERVICE_AREA_STATUSES).default("active"),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine((data) => data.leadTimeMaxDays >= data.leadTimeMinDays, {
    message: "leadTimeMaxDays must be greater than or equal to leadTimeMinDays.",
    path: ["leadTimeMaxDays"],
  })

export const updateServiceAreaSchema = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    originCountry: z.string().trim().min(2).max(100).optional(),
    originCity: z.string().trim().max(100).nullable().optional(),
    destinationCountry: z.string().trim().min(2).max(100).optional(),
    destinationCity: z.string().trim().max(100).nullable().optional(),
    service: z.enum(SERVICE_MODES).optional(),
    carrierId: z.string().uuid().nullable().optional(),
    leadTimeMinDays: z.number().int().min(1).max(365).optional(),
    leadTimeMaxDays: z.number().int().min(1).max(365).optional(),
    status: z.enum(SERVICE_AREA_STATUSES).optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "Provide at least one service area field to update.",
  })
  .refine(
    (data) =>
      data.leadTimeMinDays === undefined ||
      data.leadTimeMaxDays === undefined ||
      data.leadTimeMaxDays >= data.leadTimeMinDays,
    {
      message: "leadTimeMaxDays must be greater than or equal to leadTimeMinDays.",
      path: ["leadTimeMaxDays"],
    },
  )

export const updateNotificationTemplateSchema = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    status: z.enum(NOTIFICATION_TEMPLATE_STATUSES).optional(),
    publishVersionNumber: z.number().int().min(1).max(1000).optional(),
    publishDraft: z.boolean().default(true),
    draft: z
      .object({
        subjectTemplate: z.string().trim().min(3).max(200),
        bodyTemplate: z.string().trim().min(5).max(5000),
        variables: z.array(z.string().trim().min(1).max(60)).max(25).optional(),
        changeNote: z.string().trim().max(300).nullable().optional(),
      })
      .optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.description !== undefined ||
      data.status !== undefined ||
      data.publishVersionNumber !== undefined ||
      data.draft !== undefined,
    { message: "Provide template metadata, draft content, or a version to publish." },
  )

export const testNotificationTemplateSchema = z.object({
  recipientEmail: z.string().trim().email().max(160),
  versionNumber: z.number().int().min(1).max(1000).optional(),
  variables: z
    .record(
      z.string().trim().min(1).max(60),
      z.union([z.string().max(250), z.number(), z.boolean()]),
    )
    .default({}),
})

export const retryIntegrationEventSchema = z.object({
  reason: z.string().trim().max(300).optional(),
})

export const carrierWebhookPayloadSchema = z.object({
  externalEventId: z.string().trim().min(3).max(160),
  eventType: z.string().trim().min(2).max(120),
  shipmentReference: z.string().trim().min(3).max(60).optional(),
  bookingReference: z.string().trim().min(3).max(60).optional(),
  carrierReference: z.string().trim().max(80).optional(),
  status: z
    .enum(["booked", "awaiting_pickup", "in_transit", "customs_review", "delivered", "cancelled"])
    .optional(),
  title: z.string().trim().min(2).max(140).optional(),
  location: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(1000).optional(),
  occurredAt: z.string().datetime({ offset: true }).optional(),
})

export const reportFiltersSchema = z.object({
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
  companyId: z.string().uuid().optional(),
  service: z.enum(SERVICE_MODES).optional(),
})

export const createReportExportSchema = z.object({
  reportType: z.enum(REPORT_TYPES),
  format: z.literal("csv").default("csv"),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
  companyId: z.string().uuid().optional(),
  service: z.enum(SERVICE_MODES).optional(),
})
