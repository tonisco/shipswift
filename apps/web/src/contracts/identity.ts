import { z } from "zod"

export const publicDeletionRequestSchema = z.object({
  email: z.string().trim().email("Enter the email address for the account.").max(150),
  reason: z.string().trim().max(500).optional(),
})

export const updatePreferencesSchema = z.object({
  shipmentUpdatesEmail: z.boolean().optional(),
  billingUpdatesEmail: z.boolean().optional(),
  marketingOptIn: z.boolean().optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
})

export const switchActiveCompanySchema = z.object({
  companyId: z.string().uuid("Select a valid company."),
})

export const selfDeletionSchema = z.object({
  source: z.enum(["web_settings", "mobile_settings"]).default("web_settings"),
  confirmEmail: z.string().trim().email("Enter your account email to confirm deletion."),
  reason: z.string().trim().max(500).nullable().optional(),
  currentPassword: z.string().min(1).max(200).optional(),
  totpCode: z.string().trim().min(6).max(16).optional(),
})

export const updateDeletionRequestSchema = z.object({
  status: z.enum(["completed"]),
  resolutionNotes: z.string().trim().max(1000).nullable().optional(),
})
