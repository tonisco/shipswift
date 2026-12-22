import { randomBytes } from "node:crypto"

import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_SIZE_BYTES,
} from "../../../../contracts/documents"
import {
  type ActorSessionContext,
  assertSessionAssured,
  findActiveMembership,
  isStaffAssignedToCompany,
} from "../../identity/domain/access"
import { AuthorizationError, ConflictError, ValidationError } from "../../identity/domain/errors"

export type DocumentCategory =
  | "cargo_document"
  | "commercial_document"
  | "transport_document"
  | "delivery_document"
  | "billing_document"
  | "claim_evidence"

export type DocumentReviewStatus = "awaiting_review" | "approved" | "changes_requested"
export type DocumentUploadStatus = "pending_upload" | "uploaded" | "failed"
export type DocumentScanStatus = "pending" | "clean" | "infected" | "unavailable"
export type ShipmentPartyRole = "sender" | "recipient" | "payer"

export const DOCUMENT_EVENT_TYPES = {
  NOTIFY_DOCUMENT_REVIEWED: "documents.notify_document_reviewed",
  NOTIFY_DOCUMENT_QUARANTINED: "documents.notify_document_quarantined",
} as const

export interface DocumentVersionView {
  readonly id: string
  readonly documentId: string
  readonly versionNumber: number
  readonly fileName: string
  readonly mimeType: string
  readonly sizeBytes: number
  readonly checksumSha256: string | null
  readonly storageProvider: string
  readonly storageAccountId: string
  readonly bucket: string
  readonly uploadStatus: DocumentUploadStatus
  readonly scanStatus: DocumentScanStatus
  readonly scanSummary: string | null
  readonly scannedAt: Date | null
  readonly uploadedAt: Date | null
  readonly createdAt: Date
}

export interface DocumentVersionInternal extends DocumentVersionView {
  readonly objectKey: string
  readonly uploadedById: string
}

export interface DocumentInternal {
  readonly id: string
  readonly reference: string
  readonly companyId: string
  readonly companyName: string | null
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly bookingId: string | null
  readonly invoiceId: string | null
  readonly claimId: string | null
  readonly ticketId: string | null
  readonly title: string
  readonly category: DocumentCategory
  readonly reviewStatus: DocumentReviewStatus
  readonly reviewNote: string | null
  readonly reviewedAt: Date | null
  readonly currentVersionNumber: number
  readonly createdById: string
  readonly shipmentPartyRolesForCompany: readonly ShipmentPartyRole[]
  readonly activeShipmentParties: readonly {
    readonly companyId: string
    readonly role: ShipmentPartyRole
  }[]
  readonly versions: readonly DocumentVersionInternal[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface DocumentView {
  readonly id: string
  readonly reference: string
  readonly companyId: string
  readonly companyName: string | null
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly bookingId: string | null
  readonly invoiceId: string | null
  readonly claimId: string | null
  readonly ticketId: string | null
  readonly title: string
  readonly category: DocumentCategory
  readonly reviewStatus: DocumentReviewStatus
  readonly reviewNote: string | null
  readonly reviewedAt: Date | null
  readonly currentVersionNumber: number
  readonly versions: readonly DocumentVersionView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export function generateDocumentReference(): string {
  return `DOC-${randomBytes(5).toString("hex").toUpperCase()}`
}

export function sanitizeFileName(fileName: string): string {
  const base = fileName.split(/[/\\]/).pop() ?? "document"
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "document"
}

export function buildPrivateObjectKey(input: {
  readonly companyId: string
  readonly documentId: string
  readonly versionNumber: number
  readonly versionId?: string
  readonly fileName: string
}): string {
  const safeName = sanitizeFileName(input.fileName)
  const suffix = input.versionId
    ? `-${input.versionId.slice(0, 8)}`
    : `-${randomBytes(4).toString("hex")}`
  return `private/${input.companyId}/${input.documentId}/v${input.versionNumber}${suffix}/${safeName}`
}

export function validateDocumentUploadCandidate(input: {
  readonly fileName: string
  readonly mimeType: string
  readonly sizeBytes: number
}): void {
  if (
    !ALLOWED_DOCUMENT_MIME_TYPES.includes(
      input.mimeType as (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number],
    )
  ) {
    throw new ValidationError("Unsupported document file type.", {
      mimeType: ["Allowed types are application/pdf, image/png, image/jpeg, and text/csv."],
    })
  }

  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new ValidationError("Document file cannot be empty.", {
      sizeBytes: ["File size must be positive."],
    })
  }

  if (input.sizeBytes > MAX_DOCUMENT_SIZE_BYTES) {
    throw new ValidationError("Document exceeds the 10 MB upload size limit.", {
      sizeBytes: [`Maximum allowed size is ${MAX_DOCUMENT_SIZE_BYTES} bytes.`],
    })
  }

  if (sanitizeFileName(input.fileName).length === 0) {
    throw new ValidationError("Enter a valid filename.", {
      fileName: ["Filename cannot be empty."],
    })
  }
}

export function assertDocumentDownloadAllowed(version: {
  readonly uploadStatus: DocumentUploadStatus
  readonly scanStatus: DocumentScanStatus
}): void {
  if (version.uploadStatus !== "uploaded") {
    throw new ConflictError(
      "Document upload has not completed and cannot be downloaded.",
      "document_upload_incomplete",
    )
  }

  if (version.scanStatus !== "clean") {
    throw new ConflictError(
      version.scanStatus === "infected"
        ? "Document failed malware scanning and is quarantined."
        : "Document is quarantined awaiting security scan completion.",
      "document_quarantined",
    )
  }
}

const EICAR_SIGNATURE = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
const PDF_ACTIVE_CONTENT_PATTERN = /\/(?:JavaScript|JS|Launch|OpenAction|EmbeddedFile)\b/

export function inspectDocumentBytes(input: {
  readonly bytes: Uint8Array
  readonly declaredMimeType: string
}): { readonly status: "clean" | "infected"; readonly summary: string } {
  if (input.bytes.byteLength === 0) {
    return { status: "infected", summary: "Empty payload rejected in quarantine." }
  }

  if (input.bytes.byteLength > MAX_DOCUMENT_SIZE_BYTES) {
    return { status: "infected", summary: "Oversized payload rejected in quarantine." }
  }

  const fullLatin1 = Buffer.from(input.bytes).toString("latin1")
  if (fullLatin1.includes(EICAR_SIGNATURE)) {
    return { status: "infected", summary: "Malware signature detected (EICAR test pattern)." }
  }

  // Reject Windows PE (MZ) or Linux ELF binaries disguised under another extension/MIME
  if (
    (input.bytes.byteLength >= 2 && input.bytes[0] === 0x4d && input.bytes[1] === 0x5a) ||
    (input.bytes.byteLength >= 4 &&
      input.bytes[0] === 0x7f &&
      input.bytes[1] === 0x45 &&
      input.bytes[2] === 0x4c &&
      input.bytes[3] === 0x46)
  ) {
    return { status: "infected", summary: "Executable binary content rejected." }
  }

  if (input.declaredMimeType === "application/pdf") {
    if (!fullLatin1.startsWith("%PDF-")) {
      return {
        status: "infected",
        summary: "File content does not match declared application/pdf header.",
      }
    }
    if (PDF_ACTIVE_CONTENT_PATTERN.test(fullLatin1)) {
      return {
        status: "infected",
        summary: "PDF active script or embedded action content rejected in quarantine.",
      }
    }
    return { status: "clean", summary: "Verified PDF header and malware scan clean." }
  }

  if (input.declaredMimeType === "image/png") {
    const isPng =
      input.bytes.byteLength >= 8 &&
      input.bytes[0] === 0x89 &&
      input.bytes[1] === 0x50 &&
      input.bytes[2] === 0x4e &&
      input.bytes[3] === 0x47 &&
      input.bytes[4] === 0x0d &&
      input.bytes[5] === 0x0a &&
      input.bytes[6] === 0x1a &&
      input.bytes[7] === 0x0a
    return isPng
      ? { status: "clean", summary: "Verified PNG signature and malware scan clean." }
      : { status: "infected", summary: "File content does not match declared image/png header." }
  }

  if (input.declaredMimeType === "image/jpeg") {
    const isJpeg =
      input.bytes.byteLength >= 3 &&
      input.bytes[0] === 0xff &&
      input.bytes[1] === 0xd8 &&
      input.bytes[2] === 0xff
    return isJpeg
      ? { status: "clean", summary: "Verified JPEG signature and malware scan clean." }
      : { status: "infected", summary: "File content does not match declared image/jpeg header." }
  }

  if (input.declaredMimeType === "text/csv") {
    if (input.bytes.includes(0x00)) {
      return { status: "infected", summary: "Binary null bytes detected inside CSV upload." }
    }
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(input.bytes)
    } catch {
      return { status: "infected", summary: "Invalid UTF-8 byte sequence inside CSV upload." }
    }
    return { status: "clean", summary: "Verified UTF-8 CSV content and malware scan clean." }
  }

  return { status: "infected", summary: "Unsupported MIME type rejected by scanner." }
}

export function assertDocumentReviewAllowed(
  doc: Pick<DocumentInternal, "currentVersionNumber" | "versions">,
  reviewStatus: "approved" | "changes_requested",
): void {
  if (reviewStatus !== "approved") {
    return
  }
  const currentVersion = doc.versions.find((v) => v.versionNumber === doc.currentVersionNumber)
  if (!currentVersion || currentVersion.uploadStatus !== "uploaded") {
    throw new ConflictError(
      "Cannot approve a document before its current version upload completes.",
      "document_upload_incomplete",
    )
  }
  if (currentVersion.scanStatus !== "clean") {
    throw new ConflictError(
      "Cannot approve a document until the current version passes malware scanning.",
      "document_not_clean",
    )
  }
}

export const ROLE_ALLOWED_CATEGORIES: Record<ShipmentPartyRole, ReadonlySet<DocumentCategory>> = {
  sender: new Set([
    "cargo_document",
    "commercial_document",
    "transport_document",
    "claim_evidence",
  ]),
  recipient: new Set(["delivery_document", "transport_document", "claim_evidence"]),
  payer: new Set(["commercial_document", "billing_document"]),
}

function getActorShipmentPartyRoles(
  assured: ActorSessionContext,
  parties: readonly { readonly companyId: string; readonly role: ShipmentPartyRole }[],
): readonly ShipmentPartyRole[] {
  return parties
    .filter((party) => findActiveMembership(assured, party.companyId) !== null)
    .map((party) => party.role)
}

export function canCompanyOrPartyRoleAccessCategory(
  assured: ActorSessionContext,
  input: {
    readonly ownerCompanyId: string
    readonly shipmentId: string | null
    readonly category: DocumentCategory
    readonly activeShipmentParties: readonly {
      readonly companyId: string
      readonly role: ShipmentPartyRole
    }[]
  },
): boolean {
  const ownsCompany = findActiveMembership(assured, input.ownerCompanyId) !== null
  if (input.shipmentId === null || input.activeShipmentParties.length === 0) {
    return ownsCompany
  }

  const actorPartyRoles = getActorShipmentPartyRoles(assured, input.activeShipmentParties)
  if (actorPartyRoles.length > 0) {
    return actorPartyRoles.some((role) => ROLE_ALLOWED_CATEGORIES[role].has(input.category))
  }

  if (!ownsCompany) {
    return false
  }

  // If the owning company has no explicit shipment party row, hide payer-only billing docs when
  // a different active company is explicitly designated as payer on the shipment.
  const hasExternalPayer = input.activeShipmentParties.some(
    (party) => party.role === "payer" && party.companyId !== input.ownerCompanyId,
  )
  if (hasExternalPayer && input.category === "billing_document") {
    return false
  }
  return true
}

export function canActorReadDocument(
  doc: DocumentInternal,
  actor: ActorSessionContext | null,
): boolean {
  const assured = assertSessionAssured(actor)

  if (assured.staffRole === "operations") {
    return isStaffAssignedToCompany(assured, doc.companyId)
  }

  if (assured.staffRole === "finance") {
    if (!isStaffAssignedToCompany(assured, doc.companyId)) {
      return false
    }
    return (
      doc.category === "billing_document" ||
      doc.category === "commercial_document" ||
      doc.category === "claim_evidence" ||
      doc.invoiceId !== null ||
      doc.claimId !== null
    )
  }

  if (assured.staffRole !== "none") {
    return false
  }

  return canCompanyOrPartyRoleAccessCategory(assured, {
    ownerCompanyId: doc.companyId,
    shipmentId: doc.shipmentId,
    category: doc.category,
    activeShipmentParties: doc.activeShipmentParties,
  })
}

export function assertActorCanWriteDocument(
  doc: DocumentInternal,
  actor: ActorSessionContext | null,
): ActorSessionContext {
  const assured = assertSessionAssured(actor)

  if (assured.staffRole === "operations") {
    if (!isStaffAssignedToCompany(assured, doc.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
    return assured
  }

  if (assured.staffRole === "finance") {
    if (!isStaffAssignedToCompany(assured, doc.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
    const financeAllowed =
      doc.category === "billing_document" ||
      doc.category === "commercial_document" ||
      doc.category === "claim_evidence" ||
      doc.invoiceId !== null ||
      doc.claimId !== null
    if (!financeAllowed) {
      throw new AuthorizationError(
        "Finance staff cannot upload versions for this document category.",
      )
    }
    return assured
  }

  if (assured.staffRole !== "none") {
    throw new AuthorizationError("This staff role cannot modify documents.")
  }

  const canAccess = canCompanyOrPartyRoleAccessCategory(assured, {
    ownerCompanyId: doc.companyId,
    shipmentId: doc.shipmentId,
    category: doc.category,
    activeShipmentParties: doc.activeShipmentParties,
  })
  const ownsCompany = findActiveMembership(assured, doc.companyId) !== null
  if (!canAccess || (!ownsCompany && doc.createdById !== assured.userId)) {
    throw new AuthorizationError("You do not have permission to upload versions for this document.")
  }

  return assured
}

export function projectDocumentForActor(
  doc: DocumentInternal,
  actor: ActorSessionContext | null,
): DocumentView {
  if (!canActorReadDocument(doc, actor)) {
    throw new AuthorizationError("You do not have access to this document.")
  }

  return {
    id: doc.id,
    reference: doc.reference,
    companyId: doc.companyId,
    companyName: doc.companyName,
    shipmentId: doc.shipmentId,
    shipmentReference: doc.shipmentReference,
    bookingId: doc.bookingId,
    invoiceId: doc.invoiceId,
    claimId: doc.claimId,
    ticketId: doc.ticketId,
    title: doc.title,
    category: doc.category,
    reviewStatus: doc.reviewStatus,
    reviewNote: doc.reviewNote,
    reviewedAt: doc.reviewedAt,
    currentVersionNumber: doc.currentVersionNumber,
    versions: doc.versions.map((v) => ({
      id: v.id,
      documentId: v.documentId,
      versionNumber: v.versionNumber,
      fileName: v.fileName,
      mimeType: v.mimeType,
      sizeBytes: v.sizeBytes,
      checksumSha256: v.checksumSha256,
      storageProvider: v.storageProvider,
      storageAccountId: v.storageAccountId,
      bucket: v.bucket,
      uploadStatus: v.uploadStatus,
      scanStatus: v.scanStatus,
      scanSummary: v.scanSummary,
      scannedAt: v.scannedAt,
      uploadedAt: v.uploadedAt,
      createdAt: v.createdAt,
    })),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}
