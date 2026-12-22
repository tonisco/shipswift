import type {
  DocumentCategory,
  DocumentInternal,
  DocumentReviewStatus,
  DocumentScanStatus,
  DocumentVersionInternal,
  ShipmentPartyRole,
} from "../domain/document"

export interface PrivateUploadAuthorization {
  readonly uploadUrl: string
  readonly method: "PUT"
  readonly headers: Readonly<Record<string, string>>
  readonly expiresAt: Date
}

export interface PrivateDownloadAccess {
  readonly downloadUrl: string
  readonly headers?: Readonly<Record<string, string>>
  readonly expiresAt: Date
}

export interface StoredObjectInspection {
  readonly exists: boolean
  readonly sizeBytes: number
  readonly contentType?: string
  readonly eTag?: string
  readonly versionId?: string
}

export interface PrivateObjectStore {
  readonly storageProvider: string
  readonly storageAccountId: string
  readonly bucket: string
  authorizeUpload(input: {
    readonly objectKey: string
    readonly mimeType: string
    readonly sizeBytes: number
    readonly expiresInSeconds: number
  }): Promise<PrivateUploadAuthorization>
  writeObjectBytes(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly bytes: Uint8Array
    readonly mimeType?: string
  }): Promise<void>
  inspectObject(input: {
    readonly bucket: string
    readonly objectKey: string
  }): Promise<StoredObjectInspection>
  readObjectBytes(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly maxBytes?: number
  }): Promise<Uint8Array>
  issueDownloadAccess(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly fileName: string
    readonly mimeType: string
    readonly expiresInSeconds: number
    readonly expectedChecksumSha256?: string | null
    readonly expectedETag?: string
    readonly expectedVersionId?: string
  }): Promise<PrivateDownloadAccess>
  removeObject(input: { readonly bucket: string; readonly objectKey: string }): Promise<void>
}

export interface FileScanner {
  readonly provider: string
  scanObject(input: {
    readonly bytes: Uint8Array
    readonly fileName: string
    readonly mimeType: string
    readonly sizeBytes: number
  }): Promise<{
    readonly status: "pending" | "clean" | "infected" | "unavailable"
    readonly summary: string
  }>
}

export interface DocumentListCursor {
  readonly createdAt: Date
  readonly id: string
}

export interface DocumentsRepository {
  resolveParentOwnership(input: {
    readonly companyId?: string
    readonly shipmentId?: string
    readonly bookingId?: string
    readonly invoiceId?: string
    readonly claimId?: string
    readonly ticketId?: string
  }): Promise<{
    readonly companyId: string
    readonly shipmentId: string | null
    readonly bookingId: string | null
    readonly invoiceId: string | null
    readonly claimId: string | null
    readonly ticketId: string | null
    readonly shipmentPartyCompanyIds: readonly string[]
    readonly activeShipmentParties: readonly {
      readonly companyId: string
      readonly role: ShipmentPartyRole
    }[]
  } | null>

  createDocumentWithInitialVersionAtomic(input: {
    readonly documentId: string
    readonly versionId: string
    readonly reference: string
    readonly companyId: string
    readonly shipmentId: string | null
    readonly bookingId: string | null
    readonly invoiceId: string | null
    readonly claimId: string | null
    readonly ticketId: string | null
    readonly title: string
    readonly category: DocumentCategory
    readonly fileName: string
    readonly mimeType: string
    readonly sizeBytes: number
    readonly storageProvider: string
    readonly storageAccountId: string
    readonly bucket: string
    readonly objectKey: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly document: DocumentInternal; readonly idempotentReplay: boolean }>

  createNewVersionAtomic(input: {
    readonly documentId: string
    readonly versionId: string
    readonly fileName: string
    readonly mimeType: string
    readonly sizeBytes: number
    readonly storageProvider: string
    readonly storageAccountId: string
    readonly bucket: string
    readonly objectKey: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<{ readonly document: DocumentInternal; readonly version: DocumentVersionInternal }>

  listDocumentsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly staffRole: "none" | "operations" | "finance" | "config_admin"
    readonly shipmentId?: string
    readonly reviewStatus?: DocumentReviewStatus
    readonly category?: DocumentCategory
    readonly search?: string
    readonly limit: number
    readonly cursor?: DocumentListCursor | null
  }): Promise<{ readonly items: readonly DocumentInternal[]; readonly nextCursor: string | null }>

  findDocumentById(documentId: string): Promise<DocumentInternal | null>

  recordUploadScanResultAtomic(input: {
    readonly documentId: string
    readonly versionId: string
    readonly actualSizeBytes: number
    readonly checksumSha256: string | null
    readonly scanStatus: DocumentScanStatus
    readonly scanSummary: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<DocumentInternal>

  reviewDocumentAtomic(input: {
    readonly documentId: string
    readonly reviewStatus: "approved" | "changes_requested"
    readonly reviewNote: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<DocumentInternal>

  recordDownloadIssuedAudit(input: {
    readonly documentId: string
    readonly versionNumber: number
    readonly companyId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void>

  countDashboardDocumentsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly staffRole: "none" | "operations" | "finance" | "config_admin"
  }): Promise<{ readonly documentsAwaitingReview: number; readonly documentsQuarantined: number }>

  listQuarantinedVersionsForRescan(limit: number): Promise<
    readonly {
      readonly documentId: string
      readonly versionId: string
      readonly versionNumber: number
      readonly fileName: string
      readonly mimeType: string
      readonly sizeBytes: number
      readonly checksumSha256: string | null
      readonly storageProvider: string
      readonly storageAccountId: string
      readonly bucket: string
      readonly objectKey: string
    }[]
  >
}
