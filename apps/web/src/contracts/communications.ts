import { z } from "zod"

export const INQUIRY_TOPICS = [
  "Planning a shipment",
  "Ocean freight",
  "Air freight",
  "Road freight",
  "Something else",
] as const

export const publicInquirySchema = z.object({
  name: z.string().trim().min(2, "Enter your name.").max(100),
  email: z.string().trim().email("Enter a valid work email address.").max(150),
  companyName: z.string().trim().min(2, "Enter your company name.").max(120),
  topic: z.string().trim().min(2).max(100),
  frequency: z.string().trim().max(100).optional(),
  message: z
    .string()
    .trim()
    .min(10, "Share at least 10 characters about your shipment or question.")
    .max(2000),
})

export const updateInquiryStatusSchema = z.object({
  status: z.enum(["received", "queued", "dispatched", "failed", "resolved"]),
  resolutionNotes: z.string().trim().max(1000).nullable().optional(),
})
