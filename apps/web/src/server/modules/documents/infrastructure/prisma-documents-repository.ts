import type { Prisma } from "../../../../generated/prisma/client"
import { getPrismaClient } from "../../../infrastructure/prisma"
import { ConflictError, NotFoundError } from "../../identity/domain/errors"
import type { DocumentListCursor, DocumentsRepository } from "../application/ports"
import {
  DOCUMENT_EVENT_TYPES,
  type DocumentCategory,
  type DocumentInternal,
  type DocumentReviewStatus,
  type DocumentScanStatus,
  type DocumentVersionInternal,
  type ShipmentPartyRole,
} from "../domain/document"

const documentInclude = {
  company: { select: { name: true, primaryEmail: true } },
  shipment: {
    select: {
      reference: true,
      parties: {
        where: { active: true },
        select: { companyId: true, role: true },
      },
    },
  },
  versions: {
    orderBy: [{ versionNumber: "desc" as const }],
  },
} satisfies Prisma.DocumentInclude

type DocumentWithIncludes = Prisma.DocumentGetPayload<{ include: typeof documentInclude }>

function mapVersion(
  v: Prisma.DocumentVersionGetPayload<Record<string, never>>,
): DocumentVersionInternal {
  return {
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
    objectKey: v.objectKey,
    uploadStatus: v.uploadStatus,
    scanStatus: v.scanStatus,
    scanSummary: v.scanSummary,
    scannedAt: v.scannedAt,
    uploadedById: v.uploadedById,
    uploadedAt: v.uploadedAt,
    createdAt: v.createdAt,
  }
}

function mapDocument(doc: DocumentWithIncludes): DocumentInternal {
  const parties = doc.shipment?.parties ?? []
  return {
    id: doc.id,
    reference: doc.reference,
    companyId: doc.companyId,
    companyName: doc.company.name,
    shipmentId: doc.shipmentId,
    shipmentReference: doc.shipment?.reference ?? null,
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
    createdById: doc.createdById,
    shipmentPartyRolesForCompany: parties
      .filter((p) => p.companyId === doc.companyId)
      .map((p) => p.role),
    activeShipmentParties: parties.map((p) => ({
      companyId: p.companyId,
      role: p.role,
    })),
    versions: doc.versions.map(mapVersion),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

async function lockAndCheckIdempotency<T>(
  tx: Prisma.TransactionClient,
  scopeKey: string,
  requestHash: string,
  now: Date,
): Promise<T | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${scopeKey}))`
  const existing = await tx.idempotencyKey.findUnique({ where: { scopeKey } })
  if (!existing) return null
  if (existing.expiresAt.getTime() <= now.getTime()) {
    await tx.idempotencyKey.delete({ where: { scopeKey } })
    return null
  }
  if (existing.requestHash !== requestHash) {
    throw new ConflictError(
      "Idempotency-Key was reused with a different request payload.",
      "idempotency_key_mismatch",
    )
  }
  return existing.responseBody as T
}

async function saveIdempotencyResult(
  tx: Prisma.TransactionClient,
  input: {
    readonly scopeKey: string
    readonly requestHash: string
    readonly statusCode: number
    readonly responseBody: unknown
    readonly now: Date
  },
): Promise<void> {
  await tx.idempotencyKey.create({
    data: {
      scopeKey: input.scopeKey,
      requestHash: input.requestHash,
      statusCode: input.statusCode,
      responseBody: input.responseBody as Prisma.InputJsonValue,
      expiresAt: new Date(input.now.getTime() + 24 * 60 * 60_000),
    },
  })
}

export class PrismaDocumentsRepository implements DocumentsRepository {
  async resolveParentOwnership(input: {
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
  } | null> {
    const prisma = getPrismaClient()
    let companyId = input.companyId ?? null
    let shipmentId = input.shipmentId ?? null
    const bookingId = input.bookingId ?? null
    const invoiceId = input.invoiceId ?? null
    const claimId = input.claimId ?? null
    const ticketId = input.ticketId ?? null
    let shipmentCompanyId: string | null = null
    let shipmentBookingId: string | null = null
    let activeShipmentParties: { companyId: string; role: ShipmentPartyRole }[] = []

    if (shipmentId) {
      const shipment = await prisma.shipment.findUnique({
        where: { id: shipmentId },
        select: {
          companyId: true,
          bookingId: true,
          parties: { where: { active: true }, select: { companyId: true, role: true } },
        },
      })
      if (!shipment) return null
      if (bookingId && shipment.bookingId !== bookingId) return null
      if (companyId && companyId !== shipment.companyId) {
        const isParty = shipment.parties.some((p) => p.companyId === companyId)
        if (!isParty) return null
      }
      shipmentCompanyId = shipment.companyId
      shipmentBookingId = shipment.bookingId
      companyId = shipment.companyId
      activeShipmentParties = shipment.parties.map((p) => ({
        companyId: p.companyId,
        role: p.role,
      }))
    }

    if (bookingId) {
      const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: { companyId: true },
      })
      if (!booking) return null
      if (shipmentBookingId && shipmentBookingId !== bookingId) return null
      if (companyId && companyId !== booking.companyId) return null
      companyId = booking.companyId
    }

    if (invoiceId) {
      const invoice = await prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: { companyId: true, shipmentId: true, bookingId: true },
      })
      if (!invoice) return null
      if (shipmentId && invoice.shipmentId && invoice.shipmentId !== shipmentId) return null
      if (bookingId && invoice.bookingId && invoice.bookingId !== bookingId) return null
      const payerPartyOnShipment = activeShipmentParties.some(
        (p) => p.role === "payer" && p.companyId === invoice.companyId,
      )
      if (companyId && companyId !== invoice.companyId && !payerPartyOnShipment) {
        if (!shipmentId || !input.companyId) {
          // If companyId came from shipment owner and invoice belongs to designated payer party,
          // check whether invoice.companyId is an active payer party on invoice.shipmentId.
        }
        return null
      }
      companyId = invoice.companyId
      if (!shipmentId && invoice.shipmentId) {
        shipmentId = invoice.shipmentId
        const linkedShipment = await prisma.shipment.findUnique({
          where: { id: invoice.shipmentId },
          select: {
            companyId: true,
            parties: { where: { active: true }, select: { companyId: true, role: true } },
          },
        })
        if (linkedShipment) {
          shipmentCompanyId = linkedShipment.companyId
          activeShipmentParties = linkedShipment.parties.map((p) => ({
            companyId: p.companyId,
            role: p.role,
          }))
        }
      }
    }

    if (claimId) {
      const claim = await prisma.claim.findUnique({
        where: { id: claimId },
        select: { companyId: true, shipmentId: true },
      })
      if (!claim) return null
      if (shipmentId && claim.shipmentId !== shipmentId) return null
      if (companyId && companyId !== claim.companyId) {
        const isParty = activeShipmentParties.some((p) => p.companyId === claim.companyId)
        if (!isParty && shipmentCompanyId !== claim.companyId) return null
      }
      companyId = claim.companyId
      if (!shipmentId) {
        shipmentId = claim.shipmentId
        const linkedShipment = await prisma.shipment.findUnique({
          where: { id: claim.shipmentId },
          select: {
            parties: { where: { active: true }, select: { companyId: true, role: true } },
          },
        })
        if (linkedShipment) {
          activeShipmentParties = linkedShipment.parties.map((p) => ({
            companyId: p.companyId,
            role: p.role,
          }))
        }
      }
    }

    if (ticketId) {
      const ticket = await prisma.supportTicket.findUnique({
        where: { id: ticketId },
        select: { companyId: true, shipmentId: true },
      })
      if (!ticket) return null
      if (shipmentId && ticket.shipmentId && ticket.shipmentId !== shipmentId) return null
      if (companyId && companyId !== ticket.companyId) return null
      companyId = ticket.companyId
      if (!shipmentId && ticket.shipmentId) {
        shipmentId = ticket.shipmentId
        const linkedShipment = await prisma.shipment.findUnique({
          where: { id: ticket.shipmentId },
          select: {
            parties: { where: { active: true }, select: { companyId: true, role: true } },
          },
        })
        if (linkedShipment) {
          activeShipmentParties = linkedShipment.parties.map((p) => ({
            companyId: p.companyId,
            role: p.role,
          }))
        }
      }
    }

    if (!companyId) return null
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    })
    if (!company) return null

    return {
      companyId,
      shipmentId,
      bookingId,
      invoiceId,
      claimId,
      ticketId,
      shipmentPartyCompanyIds: activeShipmentParties.map((p) => p.companyId),
      activeShipmentParties,
    }
  }

  async createDocumentWithInitialVersionAtomic(input: {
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
  }): Promise<{ readonly document: DocumentInternal; readonly idempotentReplay: boolean }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `document.upload:${input.companyId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{ readonly documentId: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          const existing = await tx.document.findUniqueOrThrow({
            where: { id: cached.documentId },
            include: documentInclude,
          })
          return { document: mapDocument(existing), idempotentReplay: true }
        }
      }

      const created = await tx.document.create({
        data: {
          id: input.documentId,
          reference: input.reference,
          companyId: input.companyId,
          shipmentId: input.shipmentId,
          bookingId: input.bookingId,
          invoiceId: input.invoiceId,
          claimId: input.claimId,
          ticketId: input.ticketId,
          title: input.title,
          category: input.category,
          reviewStatus: "awaiting_review",
          currentVersionNumber: 1,
          createdById: input.actorId,
          versions: {
            create: {
              id: input.versionId,
              versionNumber: 1,
              fileName: input.fileName,
              mimeType: input.mimeType,
              sizeBytes: input.sizeBytes,
              storageProvider: input.storageProvider,
              storageAccountId: input.storageAccountId,
              bucket: input.bucket,
              objectKey: input.objectKey,
              uploadStatus: "pending_upload",
              scanStatus: "pending",
              uploadedById: input.actorId,
            },
          },
        },
        include: documentInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "documents.upload_initiated",
          resourceType: "document",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            reference: created.reference,
            category: created.category,
            versionNumber: 1,
            storageProvider: input.storageProvider,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: { documentId: created.id },
          now,
        })
      }

      return { document: mapDocument(created), idempotentReplay: false }
    })
  }

  async createNewVersionAtomic(input: {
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
  }): Promise<{ readonly document: DocumentInternal; readonly version: DocumentVersionInternal }> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; company_id: string; current_version_number: number }>
      >`
        SELECT id, company_id, current_version_number
        FROM documents
        WHERE id = ${input.documentId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Document not found.")

      const nextVersion = row.current_version_number + 1
      const version = await tx.documentVersion.create({
        data: {
          id: input.versionId,
          documentId: row.id,
          versionNumber: nextVersion,
          fileName: input.fileName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          storageProvider: input.storageProvider,
          storageAccountId: input.storageAccountId,
          bucket: input.bucket,
          objectKey: input.objectKey,
          uploadStatus: "pending_upload",
          scanStatus: "pending",
          uploadedById: input.actorId,
        },
      })

      const updated = await tx.document.update({
        where: { id: row.id },
        data: {
          currentVersionNumber: nextVersion,
          reviewStatus: "awaiting_review",
        },
        include: documentInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "documents.version_initiated",
          resourceType: "document",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: { versionNumber: nextVersion },
        },
      })

      return {
        document: mapDocument(updated),
        version: mapVersion(version),
      }
    })
  }

  async listDocumentsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly staffRole: "none" | "operations" | "finance" | "config_admin"
    readonly shipmentId?: string
    readonly reviewStatus?: DocumentReviewStatus
    readonly category?: DocumentCategory
    readonly search?: string
    readonly limit: number
    readonly cursor?: DocumentListCursor | null
  }): Promise<{ readonly items: readonly DocumentInternal[]; readonly nextCursor: string | null }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) {
      return { items: [], nextCursor: null }
    }

    const companyIds = [...input.companyIds]
    const filters: Prisma.DocumentWhereInput[] = [
      input.isStaff
        ? { companyId: { in: companyIds } }
        : {
            OR: [
              { companyId: { in: companyIds } },
              {
                shipment: {
                  parties: {
                    some: {
                      companyId: { in: companyIds },
                      active: true,
                    },
                  },
                },
              },
            ],
          },
    ]

    if (input.shipmentId) filters.push({ shipmentId: input.shipmentId })
    if (input.reviewStatus) filters.push({ reviewStatus: input.reviewStatus })
    if (input.category) filters.push({ category: input.category })
    if (input.search) {
      filters.push({
        OR: [
          { reference: { contains: input.search, mode: "insensitive" } },
          { title: { contains: input.search, mode: "insensitive" } },
        ],
      })
    }
    if (input.cursor) {
      filters.push({
        OR: [
          { createdAt: { lt: input.cursor.createdAt } },
          { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
        ],
      })
    }

    const where: Prisma.DocumentWhereInput = { AND: filters }

    const rows = await prisma.document.findMany({
      where,
      include: documentInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    const nextCursor =
      hasMore && last
        ? Buffer.from(
            JSON.stringify({ createdAt: last.createdAt.toISOString(), id: last.id }),
            "utf8",
          ).toString("base64url")
        : null

    return {
      items: pageRows.map(mapDocument),
      nextCursor,
    }
  }

  async findDocumentById(documentId: string): Promise<DocumentInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.document.findUnique({
      where: { id: documentId },
      include: documentInclude,
    })
    return row ? mapDocument(row) : null
  }

  async recordUploadScanResultAtomic(input: {
    readonly documentId: string
    readonly versionId: string
    readonly actualSizeBytes: number
    readonly checksumSha256: string | null
    readonly scanStatus: DocumentScanStatus
    readonly scanSummary: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<DocumentInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const doc = await tx.document.findUnique({
        where: { id: input.documentId },
        include: { company: { select: { name: true, primaryEmail: true } } },
      })
      if (!doc) throw new NotFoundError("Document not found.")

      await tx.documentVersion.update({
        where: { id: input.versionId },
        data: {
          sizeBytes: input.actualSizeBytes,
          checksumSha256: input.checksumSha256,
          uploadStatus: "uploaded",
          scanStatus: input.scanStatus,
          scanSummary: input.scanSummary,
          scannedAt: now,
          uploadedAt: now,
        },
      })

      if (
        input.scanStatus === "infected" ||
        input.scanStatus === "unavailable" ||
        input.scanStatus === "pending"
      ) {
        const dedupeKey = `document_quarantined:${doc.id}`
        await tx.exceptionItem.upsert({
          where: { activeDedupeKey: dedupeKey },
          create: {
            companyId: doc.companyId,
            shipmentId: doc.shipmentId,
            bookingId: doc.bookingId,
            exceptionType: "document_quarantined",
            activeDedupeKey: dedupeKey,
            reason: `${doc.reference}: ${input.scanSummary}`,
            status: "open",
            nextAction: "Inspect quarantined document or request a clean replacement upload.",
          },
          update: {
            reason: `${doc.reference}: ${input.scanSummary}`,
          },
        })

        await tx.outboxEvent.create({
          data: {
            eventType: DOCUMENT_EVENT_TYPES.NOTIFY_DOCUMENT_QUARANTINED,
            aggregateType: "document",
            aggregateId: doc.id,
            payload: {
              documentId: doc.id,
              documentReference: doc.reference,
              title: doc.title,
              scanStatus: input.scanStatus,
              scanSummary: input.scanSummary,
              customerEmail: doc.company.primaryEmail,
              companyName: doc.company.name,
            },
          },
        })
      } else if (input.scanStatus === "clean") {
        await tx.exceptionItem.updateMany({
          where: {
            activeDedupeKey: `document_quarantined:${doc.id}`,
            status: { in: ["open", "in_progress"] },
          },
          data: {
            status: "resolved",
            activeDedupeKey: null,
            resolvedById: input.actorId,
            resolvedAt: now,
          },
        })
      }

      await tx.auditEvent.create({
        data: {
          companyId: doc.companyId,
          actorId: input.actorId,
          action: "documents.upload_completed",
          resourceType: "document",
          resourceId: doc.id,
          requestId: input.requestId,
          metadata: {
            versionId: input.versionId,
            scanStatus: input.scanStatus,
            actualSizeBytes: input.actualSizeBytes,
          },
        },
      })

      const refreshed = await tx.document.findUniqueOrThrow({
        where: { id: doc.id },
        include: documentInclude,
      })
      return mapDocument(refreshed)
    })
  }

  async reviewDocumentAtomic(input: {
    readonly documentId: string
    readonly reviewStatus: "approved" | "changes_requested"
    readonly reviewNote: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<DocumentInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM documents WHERE id = ${input.documentId}::uuid FOR UPDATE`
      const currentDoc = await tx.document.findUnique({
        where: { id: input.documentId },
        include: { versions: true },
      })
      if (!currentDoc) {
        throw new NotFoundError("Document not found.")
      }
      if (input.reviewStatus === "approved") {
        const currentVer = currentDoc.versions.find(
          (v) => v.versionNumber === currentDoc.currentVersionNumber,
        )
        if (!currentVer || currentVer.uploadStatus !== "uploaded") {
          throw new ConflictError(
            "Cannot approve a document before its current version upload completes.",
            "document_upload_incomplete",
          )
        }
        if (currentVer.scanStatus !== "clean") {
          throw new ConflictError(
            "Cannot approve a document until the current version passes malware scanning.",
            "document_not_clean",
          )
        }
      }

      const updated = await tx.document.update({
        where: { id: input.documentId },
        data: {
          reviewStatus: input.reviewStatus,
          reviewNote: input.reviewNote,
          reviewedById: input.actorId,
          reviewedAt: now,
        },
        include: documentInclude,
      })

      const memberships = await tx.companyMembership.findMany({
        where: { companyId: updated.companyId, status: "active" },
        select: { userId: true },
      })
      if (memberships.length > 0) {
        await tx.notification.createMany({
          data: memberships.map((m) => ({
            userId: m.userId,
            companyId: updated.companyId,
            title: `Document ${updated.reference}: ${input.reviewStatus.replaceAll("_", " ")}`,
            body: input.reviewNote ?? `Review status updated for "${updated.title}".`,
            resourceType: "document",
            resourceId: updated.id,
            reference: updated.reference,
          })),
        })
      }

      await tx.outboxEvent.create({
        data: {
          eventType: DOCUMENT_EVENT_TYPES.NOTIFY_DOCUMENT_REVIEWED,
          aggregateType: "document",
          aggregateId: updated.id,
          payload: {
            documentId: updated.id,
            documentReference: updated.reference,
            title: updated.title,
            reviewStatus: input.reviewStatus,
            reviewNote: input.reviewNote,
            customerEmail: updated.company.primaryEmail,
            companyName: updated.company.name,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: updated.companyId,
          actorId: input.actorId,
          action: "documents.reviewed",
          resourceType: "document",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: {
            reviewStatus: input.reviewStatus,
            reviewNote: input.reviewNote,
          },
        },
      })

      return mapDocument(updated)
    })
  }

  async recordDownloadIssuedAudit(input: {
    readonly documentId: string
    readonly versionNumber: number
    readonly companyId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void> {
    const prisma = getPrismaClient()
    await prisma.auditEvent.create({
      data: {
        companyId: input.companyId,
        actorId: input.actorId,
        action: "documents.download_url_issued",
        resourceType: "document",
        resourceId: input.documentId,
        requestId: input.requestId,
        metadata: { versionNumber: input.versionNumber },
      },
    })
  }

  async countDashboardDocumentsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly staffRole: "none" | "operations" | "finance" | "config_admin"
  }): Promise<{ readonly documentsAwaitingReview: number; readonly documentsQuarantined: number }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0 || input.staffRole === "config_admin") {
      return { documentsAwaitingReview: 0, documentsQuarantined: 0 }
    }

    const companyIds = [...input.companyIds]
    const isFinance = input.staffRole === "finance"

    const rows = await prisma.$queryRaw<Array<{ awaiting_review: number; quarantined: number }>>`
      SELECT
        COUNT(*) FILTER (WHERE d.review_status = 'awaiting_review')::int AS awaiting_review,
        COUNT(*) FILTER (
          WHERE dv.scan_status IN ('infected', 'unavailable')
             OR (dv.upload_status = 'uploaded' AND dv.scan_status = 'pending')
        )::int AS quarantined
      FROM documents d
      LEFT JOIN document_versions dv
        ON dv.document_id = d.id
       AND dv.version_number = d.current_version_number
      WHERE (
        (
          ${input.isStaff}::boolean
          AND d.company_id = ANY(${companyIds}::uuid[])
          AND (
            NOT ${isFinance}::boolean
            OR d.category IN ('billing_document', 'commercial_document', 'claim_evidence')
            OR d.invoice_id IS NOT NULL
            OR d.claim_id IS NOT NULL
          )
        )
        OR (
          NOT ${input.isStaff}::boolean
          AND (
            d.company_id = ANY(${companyIds}::uuid[])
            OR (
              d.shipment_id IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM shipment_parties sp
                WHERE sp.shipment_id = d.shipment_id
                  AND sp.active = true
                  AND sp.company_id = ANY(${companyIds}::uuid[])
                  AND (
                    (sp.role = 'sender' AND d.category IN ('cargo_document', 'commercial_document', 'transport_document', 'claim_evidence'))
                    OR (sp.role = 'recipient' AND d.category IN ('delivery_document', 'transport_document', 'claim_evidence'))
                    OR (sp.role = 'payer' AND d.category IN ('commercial_document', 'billing_document'))
                  )
              )
            )
          )
        )
      )
    `
    return {
      documentsAwaitingReview: rows[0]?.awaiting_review ?? 0,
      documentsQuarantined: rows[0]?.quarantined ?? 0,
    }
  }

  async listQuarantinedVersionsForRescan(limit: number) {
    const prisma = getPrismaClient()
    const rows = await prisma.documentVersion.findMany({
      where: {
        uploadStatus: "uploaded",
        scanStatus: { in: ["unavailable", "pending"] },
      },
      orderBy: [{ scannedAt: "asc" }, { createdAt: "asc" }],
      take: limit,
    })
    return rows.map((row) => ({
      documentId: row.documentId,
      versionId: row.id,
      versionNumber: row.versionNumber,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      checksumSha256: row.checksumSha256,
      storageProvider: row.storageProvider,
      storageAccountId: row.storageAccountId,
      bucket: row.bucket,
      objectKey: row.objectKey,
    }))
  }
}
