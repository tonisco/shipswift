import { createHash, randomUUID } from "node:crypto"

import {
  type ActorSessionContext,
  assertSessionAssured,
  isStaffAssignedToCompany,
} from "../../identity/domain/access"
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../identity/domain/errors"
import {
  assertActorCanWriteDocument,
  assertDocumentDownloadAllowed,
  assertDocumentReviewAllowed,
  buildPrivateObjectKey,
  canCompanyOrPartyRoleAccessCategory,
  type DocumentCategory,
  type DocumentReviewStatus,
  type DocumentScanStatus,
  type DocumentView,
  generateDocumentReference,
  projectDocumentForActor,
  type ShipmentPartyRole,
  validateDocumentUploadCandidate,
} from "../domain/document"
import type {
  DocumentListCursor,
  DocumentsRepository,
  FileScanner,
  PrivateDownloadAccess,
  PrivateObjectStore,
  PrivateUploadAuthorization,
} from "./ports"

export interface DocumentsServiceDeps {
  readonly repo: DocumentsRepository
  readonly defaultObjectStore: PrivateObjectStore
  readonly resolveObjectStore: (location: {
    readonly storageProvider: string
    readonly storageAccountId: string
    readonly bucket: string
  }) => PrivateObjectStore
  readonly scanner: FileScanner
}

const UPLOAD_TTL_SECONDS = 900
const DOWNLOAD_TTL_SECONDS = 300

function hashPayload(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), "utf8").toString(
    "base64url",
  )
}

function decodeCursor(raw: string): DocumentListCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      createdAt?: string
      id?: string
    }
    if (!parsed || typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      throw new Error("bad")
    }
    const createdAt = new Date(parsed.createdAt)
    if (Number.isNaN(createdAt.getTime()) || parsed.id.length === 0) {
      throw new Error("bad")
    }
    return { createdAt, id: parsed.id }
  } catch {
    throw new ValidationError("Invalid pagination cursor.")
  }
}

function assertUploadParentAccess(
  assured: ActorSessionContext,
  parent: {
    readonly companyId: string
    readonly shipmentId: string | null
    readonly invoiceId: string | null
    readonly claimId: string | null
    readonly shipmentPartyCompanyIds: readonly string[]
    readonly activeShipmentParties: readonly {
      readonly companyId: string
      readonly role: ShipmentPartyRole
    }[]
  },
  category: DocumentCategory,
): void {
  if (assured.staffRole === "operations") {
    if (!isStaffAssignedToCompany(assured, parent.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
    return
  }
  if (assured.staffRole === "finance") {
    if (!isStaffAssignedToCompany(assured, parent.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
    const financeAllowed =
      category === "billing_document" ||
      category === "commercial_document" ||
      category === "claim_evidence" ||
      parent.invoiceId !== null ||
      parent.claimId !== null
    if (!financeAllowed) {
      throw new AuthorizationError("Finance staff cannot upload documents in this category.")
    }
    return
  }
  if (assured.staffRole !== "none") {
    throw new AuthorizationError("This staff role cannot upload documents.")
  }
  const allowed = canCompanyOrPartyRoleAccessCategory(assured, {
    ownerCompanyId: parent.companyId,
    shipmentId: parent.shipmentId,
    category,
    activeShipmentParties: parent.activeShipmentParties,
  })
  if (allowed) {
    return
  }
  throw new AuthorizationError("You do not have permission to attach documents to this parent.")
}

export async function initiateDocumentUploadForActor(
  deps: DocumentsServiceDeps,
  actor: ActorSessionContext | null,
  input: {
    readonly companyId?: string
    readonly shipmentId?: string
    readonly bookingId?: string
    readonly invoiceId?: string
    readonly claimId?: string
    readonly ticketId?: string
    readonly title: string
    readonly category: DocumentCategory
    readonly fileName: string
    readonly mimeType: string
    readonly sizeBytes: number
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<{
  readonly document: DocumentView
  readonly upload: PrivateUploadAuthorization
  readonly versionId: string
  readonly idempotentReplay: boolean
}> {
  const assured = assertSessionAssured(actor)
  validateDocumentUploadCandidate(input)

  const targetCompanyId =
    input.companyId ??
    assured.activeCompanyId ??
    (assured.staffRole === "none" ? assured.memberships[0]?.companyId : undefined)

  if (
    !targetCompanyId &&
    !input.shipmentId &&
    !input.bookingId &&
    !input.invoiceId &&
    !input.claimId &&
    !input.ticketId
  ) {
    throw new ValidationError("Specify a parent shipment, invoice, claim, ticket, or company.", {
      companyId: ["Parent company or record is required."],
    })
  }

  const parent = await deps.repo.resolveParentOwnership({
    companyId: targetCompanyId,
    shipmentId: input.shipmentId,
    bookingId: input.bookingId,
    invoiceId: input.invoiceId,
    claimId: input.claimId,
    ticketId: input.ticketId,
  })
  if (!parent) {
    throw new NotFoundError("Parent shipping or billing record not found.")
  }

  assertUploadParentAccess(assured, parent, input.category)

  const documentId = randomUUID()
  const versionId = randomUUID()
  const objectKey = buildPrivateObjectKey({
    companyId: parent.companyId,
    documentId,
    versionNumber: 1,
    versionId,
    fileName: input.fileName,
  })

  const { document, idempotentReplay } = await deps.repo.createDocumentWithInitialVersionAtomic({
    documentId,
    versionId,
    reference: generateDocumentReference(),
    companyId: parent.companyId,
    shipmentId: parent.shipmentId,
    bookingId: parent.bookingId,
    invoiceId: parent.invoiceId,
    claimId: parent.claimId,
    ticketId: parent.ticketId,
    title: input.title.trim(),
    category: input.category,
    fileName: input.fileName.trim(),
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    storageProvider: deps.defaultObjectStore.storageProvider,
    storageAccountId: deps.defaultObjectStore.storageAccountId,
    bucket: deps.defaultObjectStore.bucket,
    objectKey,
    actorId: assured.userId,
    idempotencyKey: input.idempotencyKey ?? null,
    requestHash: input.idempotencyKey
      ? hashPayload({
          companyId: parent.companyId,
          shipmentId: parent.shipmentId,
          bookingId: parent.bookingId,
          invoiceId: parent.invoiceId,
          claimId: parent.claimId,
          ticketId: parent.ticketId,
          title: input.title.trim(),
          category: input.category,
          fileName: input.fileName.trim(),
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
        })
      : null,
    requestId: input.requestId,
  })

  const activeVersion =
    document.versions.find((v) => v.versionNumber === document.currentVersionNumber) ??
    document.versions[0]!
  const store = deps.resolveObjectStore({
    storageProvider: activeVersion.storageProvider,
    storageAccountId: activeVersion.storageAccountId,
    bucket: activeVersion.bucket,
  })

  const upload = await store.authorizeUpload({
    objectKey: activeVersion.objectKey,
    mimeType: activeVersion.mimeType,
    sizeBytes: activeVersion.sizeBytes,
    expiresInSeconds: UPLOAD_TTL_SECONDS,
  })

  return {
    document: projectDocumentForActor(document, assured),
    upload,
    versionId: activeVersion.id,
    idempotentReplay,
  }
}

export async function initiateDocumentVersionUploadForActor(
  deps: DocumentsServiceDeps,
  actor: ActorSessionContext | null,
  input: {
    readonly documentId: string
    readonly fileName: string
    readonly mimeType: string
    readonly sizeBytes: number
    readonly requestId: string
  },
): Promise<{
  readonly document: DocumentView
  readonly upload: PrivateUploadAuthorization
  readonly versionId: string
}> {
  const assured = assertSessionAssured(actor)
  validateDocumentUploadCandidate(input)

  const existing = await deps.repo.findDocumentById(input.documentId)
  if (!existing) {
    throw new NotFoundError("Document not found.")
  }

  assertActorCanWriteDocument(existing, assured)
  const nextVersionNumber = existing.currentVersionNumber + 1
  const versionId = randomUUID()
  const objectKey = buildPrivateObjectKey({
    companyId: existing.companyId,
    documentId: existing.id,
    versionNumber: nextVersionNumber,
    versionId,
    fileName: input.fileName,
  })

  const { document, version } = await deps.repo.createNewVersionAtomic({
    documentId: existing.id,
    versionId,
    fileName: input.fileName.trim(),
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    storageProvider: deps.defaultObjectStore.storageProvider,
    storageAccountId: deps.defaultObjectStore.storageAccountId,
    bucket: deps.defaultObjectStore.bucket,
    objectKey,
    actorId: assured.userId,
    requestId: input.requestId,
  })

  const upload = await deps.defaultObjectStore.authorizeUpload({
    objectKey: version.objectKey,
    mimeType: version.mimeType,
    sizeBytes: version.sizeBytes,
    expiresInSeconds: UPLOAD_TTL_SECONDS,
  })

  return {
    document: projectDocumentForActor(document, assured),
    upload,
    versionId: version.id,
  }
}

export async function completeDocumentUploadForActor(
  deps: DocumentsServiceDeps,
  actor: ActorSessionContext | null,
  input: {
    readonly documentId: string
    readonly versionId?: string
    readonly checksumSha256?: string
    readonly requestId: string
  },
): Promise<DocumentView> {
  const assured = assertSessionAssured(actor)
  const existing = await deps.repo.findDocumentById(input.documentId)
  if (!existing) {
    throw new NotFoundError("Document not found.")
  }
  assertActorCanWriteDocument(existing, assured)

  const version = input.versionId
    ? existing.versions.find((v) => v.id === input.versionId)
    : existing.versions.find((v) => v.versionNumber === existing.currentVersionNumber)

  if (!version) {
    throw new NotFoundError("Document version not found.")
  }
  if (version.uploadStatus === "uploaded") {
    throw new ConflictError(
      "This document version upload has already completed; create a new version instead.",
      "document_version_already_uploaded",
    )
  }

  const store = deps.resolveObjectStore({
    storageProvider: version.storageProvider,
    storageAccountId: version.storageAccountId,
    bucket: version.bucket,
  })

  const inspected = await store.inspectObject({
    bucket: version.bucket,
    objectKey: version.objectKey,
  })
  if (!inspected.exists) {
    throw new ConflictError(
      "Uploaded object bytes were not found in private storage.",
      "document_object_missing",
    )
  }

  if (inspected.sizeBytes <= 0 || inspected.sizeBytes > 10 * 1024 * 1024) {
    throw new ValidationError("Stored object size is outside permitted bounds.")
  }

  let scanStatus: DocumentScanStatus = "unavailable"
  let scanSummary = "Security scanner unavailable; document held in quarantine."
  let bytesChecksum: string | null = null

  try {
    const bytes = await store.readObjectBytes({
      bucket: version.bucket,
      objectKey: version.objectKey,
    })
    bytesChecksum = createHash("sha256").update(bytes).digest("hex")
    if (input.checksumSha256 && input.checksumSha256.trim().toLowerCase() !== bytesChecksum) {
      scanStatus = "infected"
      scanSummary =
        "Uploaded object checksum does not match declared SHA-256 digest; held in quarantine."
    } else {
      const scanResult = await deps.scanner.scanObject({
        bytes,
        fileName: version.fileName,
        mimeType: version.mimeType,
        sizeBytes: inspected.sizeBytes,
      })
      scanStatus = scanResult.status
      scanSummary = scanResult.summary
    }
  } catch {
    scanStatus = "unavailable"
    scanSummary = "Security scanner failed; document held in quarantine."
  }

  const updated = await deps.repo.recordUploadScanResultAtomic({
    documentId: existing.id,
    versionId: version.id,
    actualSizeBytes: inspected.sizeBytes,
    checksumSha256: bytesChecksum,
    scanStatus,
    scanSummary,
    actorId: assured.userId,
    requestId: input.requestId,
  })

  return projectDocumentForActor(updated, assured)
}

export async function listDocumentsForActor(
  repo: DocumentsRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly shipmentId?: string
    readonly reviewStatus?: DocumentReviewStatus
    readonly category?: DocumentCategory
    readonly search?: string
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly DocumentView[]; readonly nextCursor: string | null }> {
  const assured = assertSessionAssured(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null

  const isStaff = assured.staffRole === "operations" || assured.staffRole === "finance"
  if (!isStaff && assured.staffRole !== "none") {
    throw new AuthorizationError("This staff role cannot access customer documents.")
  }

  const companyIds = isStaff
    ? [...assured.staffAssignedCompanyIds]
    : assured.activeCompanyId
      ? [assured.activeCompanyId]
      : assured.memberships.filter((m) => m.status === "active").map((m) => m.companyId)

  if (companyIds.length === 0) {
    return { items: [], nextCursor: null }
  }

  const result = await repo.listDocumentsForScope({
    companyIds,
    isStaff,
    staffRole: assured.staffRole,
    shipmentId: options.shipmentId,
    reviewStatus: options.reviewStatus,
    category: options.category,
    search: options.search?.trim() || undefined,
    limit,
    cursor,
  })

  const projected: DocumentView[] = []
  for (const item of result.items) {
    try {
      projected.push(projectDocumentForActor(item, assured))
    } catch {
      // Filtered out by category/party policy
    }
  }

  return {
    items: projected,
    nextCursor:
      result.nextCursor ??
      (result.items.length === limit
        ? encodeCursor(
            result.items[result.items.length - 1]!.createdAt,
            result.items[result.items.length - 1]!.id,
          )
        : null),
  }
}

export async function getDocumentForActor(
  repo: DocumentsRepository,
  actor: ActorSessionContext | null,
  documentId: string,
): Promise<DocumentView> {
  const assured = assertSessionAssured(actor)
  const doc = await repo.findDocumentById(documentId)
  if (!doc) {
    throw new NotFoundError("Document not found.")
  }
  return projectDocumentForActor(doc, assured)
}

export async function issueDocumentDownloadForActor(
  deps: DocumentsServiceDeps,
  actor: ActorSessionContext | null,
  input: {
    readonly documentId: string
    readonly versionNumber?: number
    readonly requestId: string
  },
): Promise<{ readonly download: PrivateDownloadAccess; readonly versionNumber: number }> {
  const assured = assertSessionAssured(actor)
  const doc = await deps.repo.findDocumentById(input.documentId)
  if (!doc) {
    throw new NotFoundError("Document not found.")
  }
  projectDocumentForActor(doc, assured)

  const targetVersionNumber = input.versionNumber ?? doc.currentVersionNumber
  const version = doc.versions.find((v) => v.versionNumber === targetVersionNumber)
  if (!version) {
    throw new NotFoundError("Document version not found.")
  }

  assertDocumentDownloadAllowed(version)

  const store = deps.resolveObjectStore({
    storageProvider: version.storageProvider,
    storageAccountId: version.storageAccountId,
    bucket: version.bucket,
  })

  if (!version.checksumSha256) {
    throw new ConflictError(
      "Document version is missing integrity checksum verification.",
      "document_integrity_unavailable",
    )
  }
  const inspectedBefore = await store.inspectObject({
    bucket: version.bucket,
    objectKey: version.objectKey,
  })
  if (!inspectedBefore.exists) {
    throw new ConflictError(
      "Stored document bytes were not found in private storage.",
      "document_object_missing",
    )
  }
  const storedBytes = await store.readObjectBytes({
    bucket: version.bucket,
    objectKey: version.objectKey,
  })
  const inspectedAfter = await store.inspectObject({
    bucket: version.bucket,
    objectKey: version.objectKey,
  })
  if (
    !inspectedAfter.exists ||
    (inspectedBefore.eTag && inspectedAfter.eTag && inspectedBefore.eTag !== inspectedAfter.eTag) ||
    (inspectedBefore.versionId &&
      inspectedAfter.versionId &&
      inspectedBefore.versionId !== inspectedAfter.versionId)
  ) {
    throw new ConflictError(
      "Stored document changed during integrity verification.",
      "document_integrity_mismatch",
    )
  }
  const actualSha256 = createHash("sha256").update(storedBytes).digest("hex")
  if (actualSha256 !== version.checksumSha256) {
    throw new ConflictError(
      "Stored document bytes failed SHA-256 integrity verification.",
      "document_integrity_mismatch",
    )
  }

  const download = await store.issueDownloadAccess({
    bucket: version.bucket,
    objectKey: version.objectKey,
    fileName: version.fileName,
    mimeType: version.mimeType,
    expiresInSeconds: DOWNLOAD_TTL_SECONDS,
    expectedChecksumSha256: version.checksumSha256,
    expectedETag: inspectedAfter.eTag,
    expectedVersionId: inspectedAfter.versionId,
  })

  await deps.repo.recordDownloadIssuedAudit({
    documentId: doc.id,
    versionNumber: version.versionNumber,
    companyId: doc.companyId,
    actorId: assured.userId,
    requestId: input.requestId,
  })

  return { download, versionNumber: version.versionNumber }
}

export async function reviewDocumentForStaff(
  repo: DocumentsRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly documentId: string
    readonly reviewStatus: "approved" | "changes_requested"
    readonly reviewNote: string | null
    readonly requestId: string
  },
): Promise<DocumentView> {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "operations") {
    throw new AuthorizationError(
      "Assigned operations staff permission is required to review documents.",
    )
  }

  const existing = await repo.findDocumentById(input.documentId)
  if (!existing) {
    throw new NotFoundError("Document not found.")
  }
  if (!isStaffAssignedToCompany(assured, existing.companyId)) {
    throw new AuthorizationError("You are not assigned to this customer company.")
  }

  assertDocumentReviewAllowed(existing, input.reviewStatus)

  const updated = await repo.reviewDocumentAtomic({
    documentId: existing.id,
    reviewStatus: input.reviewStatus,
    reviewNote: input.reviewNote?.trim() || null,
    actorId: assured.userId,
    requestId: input.requestId,
  })

  return projectDocumentForActor(updated, assured)
}

export async function getDocumentDashboardSummaryForActor(
  repo: DocumentsRepository,
  actor: ActorSessionContext | null,
): Promise<{ readonly documentsAwaitingReview: number; readonly documentsQuarantined: number }> {
  if (!actor || actor.staffRole === "config_admin") {
    return { documentsAwaitingReview: 0, documentsQuarantined: 0 }
  }
  const assured = assertSessionAssured(actor)
  const isStaff = assured.staffRole === "operations" || assured.staffRole === "finance"
  if (!isStaff && assured.staffRole !== "none") {
    throw new AuthorizationError("This staff role cannot access customer documents.")
  }
  const companyIds = isStaff
    ? [...assured.staffAssignedCompanyIds]
    : assured.activeCompanyId
      ? [assured.activeCompanyId]
      : assured.memberships.filter((m) => m.status === "active").map((m) => m.companyId)
  if (companyIds.length === 0) {
    return { documentsAwaitingReview: 0, documentsQuarantined: 0 }
  }
  return repo.countDashboardDocumentsForScope({
    companyIds,
    isStaff,
    staffRole: assured.staffRole,
  })
}

export async function rescanQuarantinedDocuments(
  deps: DocumentsServiceDeps,
  options: { readonly limit?: number; readonly requestId?: string } = {},
): Promise<{ readonly scanned: number; readonly resolved: number; readonly infected: number }> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100)
  const candidates = await deps.repo.listQuarantinedVersionsForRescan(limit)
  let resolved = 0
  let infected = 0

  for (const version of candidates) {
    try {
      const store = deps.resolveObjectStore({
        storageProvider: version.storageProvider,
        storageAccountId: version.storageAccountId,
        bucket: version.bucket,
      })
      const bytes = await store.readObjectBytes({
        bucket: version.bucket,
        objectKey: version.objectKey,
      })
      const actualSha256 = createHash("sha256").update(bytes).digest("hex")
      let nextStatus: DocumentScanStatus
      let summary: string
      if (version.checksumSha256 && version.checksumSha256.trim().toLowerCase() !== actualSha256) {
        nextStatus = "infected"
        summary = "Stored object checksum mismatch detected during quarantine rescan."
      } else {
        const result = await deps.scanner.scanObject({
          bytes,
          fileName: version.fileName,
          mimeType: version.mimeType,
          sizeBytes: bytes.byteLength,
        })
        nextStatus = result.status
        summary = result.summary
      }

      if (nextStatus === "clean" || nextStatus === "infected") {
        await deps.repo.recordUploadScanResultAtomic({
          documentId: version.documentId,
          versionId: version.versionId,
          actualSizeBytes: bytes.byteLength,
          checksumSha256: actualSha256,
          scanStatus: nextStatus,
          scanSummary: summary,
          actorId: "system-scanner",
          requestId: options.requestId ?? `rescan-${randomUUID()}`,
        })
        if (nextStatus === "clean") resolved += 1
        if (nextStatus === "infected") infected += 1
      }
    } catch {
      // Leave in quarantine for the next worker sweep.
    }
  }

  return { scanned: candidates.length, resolved, infected }
}
