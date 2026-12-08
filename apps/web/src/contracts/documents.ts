import { z } from "zod"

export const DOCUMENT_CATEGORIES = [
  "cargo_document",
  "commercial_document",
  "transport_document",
  "delivery_document",
  "billing_document",
  "claim_evidence",
] as const

export const DOCUMENT_REVIEW_STATUSES = [
  "awaiting_review",
  "approved",
  "changes_requested",
] as const

export const DOCUMENT_UPLOAD_STATUSES = ["pending_upload", "uploaded", "failed"] as const

export const DOCUMENT_SCAN_STATUSES = ["pending", "clean", "infected", "unavailable"] as const

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/csv",
] as const

export const MAX_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024

export const createDocumentUploadSchema = z.object({
  companyId: z.string().uuid().optional(),
  shipmentId: z.string().uuid().optional(),
  bookingId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().optional(),
  claimId: z.string().uuid().optional(),
  ticketId: z.string().uuid().optional(),
  title: z.string().trim().min(2, "Enter a document title.").max(160),
  category: z.enum(DOCUMENT_CATEGORIES),
  fileName: z.string().trim().min(1, "Select a file.").max(180),
  mimeType: z.enum(ALLOWED_DOCUMENT_MIME_TYPES, {
    error: "Only PDF, PNG, JPEG, and CSV files are supported.",
  }),
  sizeBytes: z
    .number()
    .int()
    .positive("File cannot be empty.")
    .max(MAX_DOCUMENT_SIZE_BYTES, "Maximum document size is 10 MB."),
})

export const createDocumentVersionSchema = z.object({
  fileName: z.string().trim().min(1, "Select a file.").max(180),
  mimeType: z.enum(ALLOWED_DOCUMENT_MIME_TYPES, {
    error: "Only PDF, PNG, JPEG, and CSV files are supported.",
  }),
  sizeBytes: z
    .number()
    .int()
    .positive("File cannot be empty.")
    .max(MAX_DOCUMENT_SIZE_BYTES, "Maximum document size is 10 MB."),
})

export const completeDocumentUploadSchema = z.object({
  versionId: z.string().uuid().optional(),
  checksumSha256: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
})

export const reviewDocumentSchema = z.object({
  reviewStatus: z.enum(["approved", "changes_requested"]),
  reviewNote: z.string().trim().max(1000).nullable().optional(),
})

export const downloadDocumentSchema = z.object({
  versionNumber: z.number().int().positive().optional(),
})
