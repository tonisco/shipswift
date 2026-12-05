import { z } from "zod"

import { SERVICE_MODES } from "./common"

export const COMPANY_MEMBER_ROLES = ["customer_admin", "customer_member"] as const

export const createCompanySchema = z.object({
  name: z.string().trim().min(2, "Enter your company name.").max(120),
  legalName: z.string().trim().max(150).nullable().optional(),
  country: z.string().trim().min(2, "Enter the company country.").max(100),
  addressLine1: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  postalCode: z.string().trim().max(30).nullable().optional(),
  primaryEmail: z
    .string()
    .trim()
    .email("Enter a valid company email.")
    .max(150)
    .nullable()
    .optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  defaultService: z.enum(SERVICE_MODES).default("Ocean freight"),
  defaultVolume: z.string().trim().max(100).nullable().optional(),
  defaultLane: z.string().trim().max(150).nullable().optional(),
})

export const updateCompanySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  legalName: z.string().trim().max(150).nullable().optional(),
  country: z.string().trim().min(2).max(100).optional(),
  addressLine1: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  postalCode: z.string().trim().max(30).nullable().optional(),
  primaryEmail: z.string().trim().email().max(150).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  defaultService: z.enum(SERVICE_MODES).optional(),
  defaultVolume: z.string().trim().max(100).nullable().optional(),
  defaultLane: z.string().trim().max(150).nullable().optional(),
})

export const updateBillingSettingsSchema = z.object({
  billingName: z.string().trim().min(2).max(150).optional(),
  billingEmail: z.string().trim().email("Enter a valid billing email.").max(150).optional(),
  taxId: z.string().trim().max(80).nullable().optional(),
  addressLine1: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  country: z.string().trim().min(2).max(100).optional(),
  currency: z.string().trim().length(3, "Use a 3-letter ISO currency code.").optional(),
  paymentTermsDays: z.number().int().min(0).max(180).optional(),
})

export const createInvitationSchema = z.object({
  email: z.string().trim().email("Enter a valid teammate email.").max(150),
  name: z.string().trim().max(120).nullable().optional(),
  role: z.enum(COMPANY_MEMBER_ROLES).default("customer_member"),
})

export const updateMemberRoleSchema = z.object({
  role: z.enum(COMPANY_MEMBER_ROLES),
})

export const transferAdminSchema = z.object({
  toMemberId: z.string().uuid("Select a valid team member."),
  currentPassword: z.string().min(1).max(200).optional(),
  totpCode: z.string().trim().min(6).max(16).optional(),
})

export const invitationTokenSchema = z.object({
  token: z.string().trim().min(10, "Invitation token is required.").max(200),
})

export const updateCustomerSchema = z.object({
  defaultService: z.enum(SERVICE_MODES).optional(),
  defaultLane: z.string().trim().max(150).nullable().optional(),
  primaryEmail: z.string().trim().email().max(150).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
})

export const closeCompanySchema = z.object({
  reason: z.string().trim().max(500).nullable().optional(),
  currentPassword: z.string().min(1).max(200).optional(),
  totpCode: z.string().trim().min(6).max(16).optional(),
})
