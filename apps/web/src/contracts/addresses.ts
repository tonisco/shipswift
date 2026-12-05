import { z } from "zod"

export const createAddressSchema = z.object({
  label: z.string().trim().min(2, "Enter an address label.").max(120),
  companyName: z.string().trim().min(2, "Enter a company name.").max(150),
  contactName: z.string().trim().min(2, "Enter a site contact name.").max(120),
  streetLine1: z.string().trim().min(3, "Enter a street address.").max(200),
  city: z.string().trim().min(2, "Enter a city.").max(100),
  postalCode: z.string().trim().max(30).nullable().optional(),
  country: z.string().trim().min(2, "Enter a country.").max(100),
  phone: z.string().trim().max(40).nullable().optional(),
  companyId: z.string().uuid().optional(),
})

export const updateAddressSchema = z.object({
  label: z.string().trim().min(2).max(120).optional(),
  companyName: z.string().trim().min(2).max(150).optional(),
  contactName: z.string().trim().min(2).max(120).optional(),
  streetLine1: z.string().trim().min(3).max(200).optional(),
  city: z.string().trim().min(2).max(100).optional(),
  postalCode: z.string().trim().max(30).nullable().optional(),
  country: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
})
