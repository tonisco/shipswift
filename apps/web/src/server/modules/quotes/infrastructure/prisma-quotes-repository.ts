import { randomBytes } from "node:crypto"

import type { Prisma } from "../../../../generated/prisma/client"
import { getPrismaClient } from "../../../infrastructure/prisma"
import { AuthorizationError, ConflictError, NotFoundError } from "../../identity/domain/errors"
import type {
  AcceptQuoteResult,
  CargoPersistenceInput,
  ChargeLinePersistenceInput,
  CreateCompanyQuoteResult,
  DashboardSummaryData,
  QuoteListCursor,
  QuoteListPageInternal,
  QuotesRepository,
} from "../application/ports"
import {
  assertQuoteAcceptable,
  assertQuoteEditableByCustomer,
  assertQuoteVersionEditable,
  assertVersionCreatable,
  assertVersionIssuable,
  type BookingStatus,
  isLossMakingVersion,
  type LossApprovalStatus,
  type QuoteChargeCategory,
  type QuoteRequestInternal,
  type QuoteRequestStatus,
  QUOTES_EVENT_TYPES,
  type QuoteVersionInternal,
  type QuoteVersionStatus,
} from "../domain/quote"

function generateReference(prefix: "QT" | "BK"): string {
  const year = new Date().getUTCFullYear()
  const token = randomBytes(3).toString("hex").toUpperCase()
  return `${prefix}-${year}-${token}`
}

const quoteInclude = {
  company: { select: { name: true } },
  cargoItems: { orderBy: { createdAt: "asc" as const } },
  routeLegs: { orderBy: { sequence: "asc" as const } },
  versions: {
    orderBy: { versionNumber: "desc" as const },
    include: {
      chargeLines: { orderBy: { sortOrder: "asc" as const } },
    },
  },
  bookings: {
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    take: 1,
  },
} satisfies Prisma.QuoteRequestInclude

type QuoteRecordWithIncludes = Prisma.QuoteRequestGetPayload<{
  include: typeof quoteInclude
}>

type VersionRecordWithLines = Prisma.QuoteVersionGetPayload<{
  include: { chargeLines: true }
}>

function mapVersion(row: VersionRecordWithLines): QuoteVersionInternal {
  return {
    id: row.id,
    quoteRequestId: row.quoteRequestId,
    versionNumber: row.versionNumber,
    status: row.status as QuoteVersionStatus,
    currency: row.currency,
    totalAmountMinor: row.totalAmountMinor,
    estimatedCarrierCostMinor: row.estimatedCarrierCostMinor,
    customerNote: row.customerNote,
    internalNote: row.internalNote,
    validUntil: row.validUntil,
    createdById: row.createdById,
    issuedAt: row.issuedAt,
    supersededAt: row.supersededAt,
    lossApprovalStatus: row.lossApprovalStatus as LossApprovalStatus,
    lossApprovalReason: row.lossApprovalReason,
    lossApprovedById: row.lossApprovedById,
    lossApprovedAt: row.lossApprovedAt,
    createdAt: row.createdAt,
    chargeLines: row.chargeLines.map((line) => ({
      id: line.id,
      sortOrder: line.sortOrder,
      label: line.label,
      category: line.category as QuoteChargeCategory,
      amountMinor: line.amountMinor,
      estimatedCostMinor: line.estimatedCostMinor,
    })),
  }
}

function mapQuote(row: QuoteRecordWithIncludes): QuoteRequestInternal {
  return {
    id: row.id,
    reference: row.reference,
    companyId: row.companyId,
    companyName: row.company?.name ?? row.guestCompanyName ?? null,
    createdById: row.createdById,
    guestName: row.guestName,
    guestEmail: row.guestEmail,
    guestCompanyName: row.guestCompanyName,
    origin: row.origin,
    destination: row.destination,
    service: row.service,
    preferredDate: row.preferredDate,
    status: row.status as QuoteRequestStatus,
    submittedAt: row.submittedAt,
    acceptedAt: row.acceptedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    cargoItems: row.cargoItems.map((item) => ({
      id: item.id,
      goodsDescription: item.goodsDescription,
      packageCount: item.packageCount,
      grossWeightKg: Number(item.grossWeightKg),
      weightUnit: item.weightUnit,
      lengthCm: Number(item.lengthCm),
      widthCm: Number(item.widthCm),
      heightCm: Number(item.heightCm),
      dimensionUnit: item.dimensionUnit,
    })),
    routeLegs: row.routeLegs.map((leg) => ({
      id: leg.id,
      sequence: leg.sequence,
      origin: leg.origin,
      destination: leg.destination,
      service: leg.service,
      notes: leg.notes,
    })),
    versions: row.versions.map(mapVersion),
    booking: (() => {
      const latestBooking = row.bookings[0]
      return latestBooking
        ? {
            id: latestBooking.id,
            reference: latestBooking.reference,
            status: latestBooking.status as BookingStatus,
            currency: latestBooking.currency,
            agreedSellingMinor: latestBooking.agreedSellingMinor,
            createdAt: latestBooking.createdAt,
          }
        : null
    })(),
  }
}

async function expireStaleQuotesNow(): Promise<void> {
  const prisma = getPrismaClient()
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.quoteVersion.updateMany({
      where: { status: "issued", validUntil: { lte: now } },
      data: { status: "expired" },
    })

    await tx.quoteRequest.updateMany({
      where: {
        status: "quoted",
        versions: {
          none: {
            status: "issued",
            validUntil: { gt: now },
          },
        },
      },
      data: { status: "expired" },
    })
  })
}

export class PrismaQuotesRepository implements QuotesRepository {
  async createPublicQuoteRequestAtomic(input: {
    readonly guestName: string
    readonly guestEmail: string
    readonly guestCompanyName: string
    readonly claimTokenHash: string
    readonly claimTokenExpiresAt: Date
    readonly origin: string
    readonly destination: string
    readonly service: string
    readonly preferredDate: Date | null
    readonly cargo: CargoPersistenceInput
    readonly requestId: string
  }): Promise<QuoteRequestInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const created = await tx.quoteRequest.create({
        data: {
          reference: generateReference("QT"),
          guestName: input.guestName,
          guestEmail: input.guestEmail,
          guestCompanyName: input.guestCompanyName,
          claimTokenHash: input.claimTokenHash,
          claimTokenExpiresAt: input.claimTokenExpiresAt,
          origin: input.origin,
          destination: input.destination,
          service: input.service,
          preferredDate: input.preferredDate,
          status: "submitted",
          submittedAt: now,
          cargoItems: {
            create: {
              goodsDescription: input.cargo.goodsDescription,
              packageCount: input.cargo.packageCount,
              grossWeightKg: input.cargo.grossWeightKg,
              lengthCm: input.cargo.lengthCm,
              widthCm: input.cargo.widthCm,
              heightCm: input.cargo.heightCm,
            },
          },
          routeLegs: {
            create: {
              sequence: 1,
              origin: input.origin,
              destination: input.destination,
              service: input.service,
            },
          },
        },
        include: quoteInclude,
      })

      await tx.outboxEvent.create({
        data: {
          eventType: QUOTES_EVENT_TYPES.NOTIFY_QUOTE_SUBMITTED,
          aggregateType: "quote_request",
          aggregateId: created.id,
          payload: {
            quoteId: created.id,
            reference: created.reference,
            origin: created.origin,
            destination: created.destination,
            service: created.service,
            companyLabel: input.guestCompanyName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          action: "quotes.public_submitted",
          resourceType: "quote_request",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            reference: created.reference,
            service: created.service,
          },
        },
      })

      return mapQuote(created)
    })
  }

  async claimGuestQuoteAtomic(input: {
    readonly claimTokenHash: string
    readonly userId: string
    readonly userEmail: string
    readonly companyId: string
    readonly requestId: string
  }): Promise<QuoteRequestInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string
          company_id: string | null
          guest_email: string | null
          claim_token_expires_at: Date | null
          claimed_at: Date | null
        }>
      >`
        SELECT id, company_id, guest_email, claim_token_expires_at, claimed_at
        FROM quote_requests
        WHERE claim_token_hash = ${input.claimTokenHash}
        FOR UPDATE
      `

      const row = locked[0]
      if (!row) {
        throw new NotFoundError("Guest quote claim token was not found.", "quote_claim_unavailable")
      }

      if (row.claimed_at !== null || row.company_id !== null) {
        throw new ConflictError(
          "This guest quote request has already been claimed.",
          "quote_claim_unavailable",
        )
      }

      if (row.claim_token_expires_at && row.claim_token_expires_at.getTime() <= now.getTime()) {
        throw new ConflictError("This guest quote claim token has expired.", "quote_claim_expired")
      }

      if (
        !row.guest_email ||
        row.guest_email.trim().toLowerCase() !== input.userEmail.trim().toLowerCase()
      ) {
        throw new AuthorizationError(
          "Sign in with the verified work email address entered on the guest quote request.",
          "quote_claim_email_mismatch",
        )
      }

      const updated = await tx.quoteRequest.update({
        where: { id: row.id },
        data: {
          companyId: input.companyId,
          createdById: input.userId,
          claimedAt: now,
          claimTokenHash: null,
          claimTokenExpiresAt: null,
        },
        include: quoteInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.userId,
          action: "quotes.guest_claimed",
          resourceType: "quote_request",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: { reference: updated.reference },
        },
      })

      return mapQuote(updated)
    })
  }

  async createCompanyQuoteRequestAtomic(input: {
    readonly companyId: string
    readonly createdById: string
    readonly origin: string
    readonly destination: string
    readonly service: string
    readonly preferredDate: Date | null
    readonly submitImmediately: boolean
    readonly cargo: CargoPersistenceInput
    readonly idempotencyKey?: string
    readonly requestHash?: string
    readonly requestId: string
  }): Promise<CreateCompanyQuoteResult> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const scopeKey =
        input.idempotencyKey && input.requestHash
          ? `quote.create:${input.companyId}:${input.idempotencyKey}`
          : null

      if (scopeKey && input.requestHash) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('idempotency'), hashtext(${scopeKey}))`
        const existingKey = await tx.idempotencyKey.findUnique({ where: { scopeKey } })
        if (existingKey && existingKey.expiresAt.getTime() > now.getTime()) {
          if (existingKey.requestHash !== input.requestHash) {
            throw new ConflictError(
              "Idempotency-Key was already used with a different quote request payload.",
              "idempotency_key_mismatch",
            )
          }
          const savedBody = existingKey.responseBody as { quoteId?: string } | null
          if (savedBody?.quoteId) {
            const existingQuote = await tx.quoteRequest.findUnique({
              where: { id: savedBody.quoteId },
              include: quoteInclude,
            })
            if (existingQuote) {
              return { quote: mapQuote(existingQuote), idempotentReplay: true }
            }
          }
        }
      }

      const created = await tx.quoteRequest.create({
        data: {
          reference: generateReference("QT"),
          companyId: input.companyId,
          createdById: input.createdById,
          origin: input.origin,
          destination: input.destination,
          service: input.service,
          preferredDate: input.preferredDate,
          status: input.submitImmediately ? "submitted" : "draft",
          submittedAt: input.submitImmediately ? now : null,
          cargoItems: {
            create: {
              goodsDescription: input.cargo.goodsDescription,
              packageCount: input.cargo.packageCount,
              grossWeightKg: input.cargo.grossWeightKg,
              lengthCm: input.cargo.lengthCm,
              widthCm: input.cargo.widthCm,
              heightCm: input.cargo.heightCm,
            },
          },
          routeLegs: {
            create: {
              sequence: 1,
              origin: input.origin,
              destination: input.destination,
              service: input.service,
            },
          },
        },
        include: quoteInclude,
      })

      if (input.submitImmediately) {
        await tx.outboxEvent.create({
          data: {
            eventType: QUOTES_EVENT_TYPES.NOTIFY_QUOTE_SUBMITTED,
            aggregateType: "quote_request",
            aggregateId: created.id,
            payload: {
              quoteId: created.id,
              reference: created.reference,
              origin: created.origin,
              destination: created.destination,
              service: created.service,
              companyLabel: created.company?.name ?? input.companyId,
            },
          },
        })
      }

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.createdById,
          action: input.submitImmediately ? "quotes.submitted" : "quotes.draft_created",
          resourceType: "quote_request",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            reference: created.reference,
            packageCount: input.cargo.packageCount,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await tx.idempotencyKey.upsert({
          where: { scopeKey },
          create: {
            scopeKey,
            requestHash: input.requestHash,
            statusCode: 201,
            responseBody: { quoteId: created.id },
            expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
          },
          update: {
            requestHash: input.requestHash,
            statusCode: 201,
            responseBody: { quoteId: created.id },
            expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
          },
        })
      }

      return { quote: mapQuote(created), idempotentReplay: false }
    })
  }

  async listQuotesForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly includeUnclaimedSubmitted?: boolean
    readonly status?: QuoteRequestStatus
    readonly search?: string
    readonly cursor?: QuoteListCursor
    readonly limit: number
  }): Promise<QuoteListPageInternal> {
    if (input.companyIds.length === 0 && !input.includeUnclaimedSubmitted) {
      return { items: [], hasMore: false }
    }

    await expireStaleQuotesNow()
    const prisma = getPrismaClient()
    const trimmedSearch = input.search?.trim()
    const tenantFilter: Prisma.QuoteRequestWhereInput = input.includeUnclaimedSubmitted
      ? {
          OR: [
            ...(input.companyIds.length > 0 ? [{ companyId: { in: [...input.companyIds] } }] : []),
            { companyId: null, status: "submitted" },
          ],
        }
      : { companyId: { in: [...input.companyIds] } }
    const filters: Prisma.QuoteRequestWhereInput[] = [tenantFilter]

    if (input.status) {
      filters.push({ status: input.status })
    }

    if (trimmedSearch) {
      filters.push({
        OR: [
          { reference: { contains: trimmedSearch, mode: "insensitive" } },
          { origin: { contains: trimmedSearch, mode: "insensitive" } },
          { destination: { contains: trimmedSearch, mode: "insensitive" } },
          { service: { contains: trimmedSearch, mode: "insensitive" } },
          { guestCompanyName: { contains: trimmedSearch, mode: "insensitive" } },
          { company: { name: { contains: trimmedSearch, mode: "insensitive" } } },
          {
            cargoItems: {
              some: { goodsDescription: { contains: trimmedSearch, mode: "insensitive" } },
            },
          },
        ],
      })
    }

    if (input.cursor) {
      filters.push({
        OR: [
          { createdAt: { lt: input.cursor.createdAt } },
          {
            AND: [{ createdAt: input.cursor.createdAt }, { id: { lt: input.cursor.id } }],
          },
        ],
      })
    }

    const rows = await prisma.quoteRequest.findMany({
      where: { AND: filters },
      include: quoteInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows

    return {
      items: pageRows.map(mapQuote),
      hasMore,
    }
  }

  async getQuoteById(quoteId: string): Promise<QuoteRequestInternal | null> {
    await expireStaleQuotesNow()
    const prisma = getPrismaClient()
    const row = await prisma.quoteRequest.findUnique({
      where: { id: quoteId },
      include: quoteInclude,
    })
    return row ? mapQuote(row) : null
  }

  async updateQuoteDraftAtomic(input: {
    readonly quoteId: string
    readonly actorId: string
    readonly companyId?: string
    readonly origin?: string
    readonly destination?: string
    readonly service?: string
    readonly preferredDate?: Date | null
    readonly submit?: boolean
    readonly cargo?: CargoPersistenceInput
    readonly idempotencyKey?: string
    readonly requestHash?: string
    readonly requestId: string
  }): Promise<QuoteRequestInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const scopeKey =
        input.idempotencyKey && input.requestHash
          ? `quote.update_draft:${input.idempotencyKey}`
          : null

      if (scopeKey && input.requestHash) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('idempotency'), hashtext(${scopeKey}))`
        const existingKey = await tx.idempotencyKey.findUnique({ where: { scopeKey } })
        if (existingKey && existingKey.expiresAt.getTime() > now.getTime()) {
          if (existingKey.requestHash !== input.requestHash) {
            throw new ConflictError(
              "Idempotency-Key was already used with a different quote draft payload.",
              "idempotency_key_mismatch",
            )
          }
          const savedBody = existingKey.responseBody as { quoteId?: string } | null
          if (savedBody?.quoteId) {
            const replayed = await tx.quoteRequest.findUnique({
              where: { id: savedBody.quoteId },
              include: quoteInclude,
            })
            if (replayed) {
              return mapQuote(replayed)
            }
          }
        }
      }

      const locked = await tx.$queryRaw<
        Array<{ id: string; status: QuoteRequestStatus; company_id: string | null }>
      >`
        SELECT id, status, company_id
        FROM quote_requests
        WHERE id = ${input.quoteId}::uuid
        FOR UPDATE
      `

      const existing = locked[0]
      if (!existing) {
        throw new NotFoundError("Quote request not found.")
      }

      assertQuoteEditableByCustomer(existing.status)

      const currentFull = await tx.quoteRequest.findUniqueOrThrow({
        where: { id: input.quoteId },
        include: { cargoItems: true, routeLegs: true },
      })

      const nextOrigin = input.origin ?? currentFull.origin
      const nextDestination = input.destination ?? currentFull.destination
      const nextService = input.service ?? currentFull.service

      if (input.cargo) {
        await tx.cargoItem.deleteMany({ where: { quoteRequestId: input.quoteId } })
        await tx.cargoItem.create({
          data: {
            quoteRequestId: input.quoteId,
            goodsDescription: input.cargo.goodsDescription,
            packageCount: input.cargo.packageCount,
            grossWeightKg: input.cargo.grossWeightKg,
            lengthCm: input.cargo.lengthCm,
            widthCm: input.cargo.widthCm,
            heightCm: input.cargo.heightCm,
          },
        })
      }

      await tx.routeLeg.updateMany({
        where: { quoteRequestId: input.quoteId, sequence: 1 },
        data: {
          origin: nextOrigin,
          destination: nextDestination,
          service: nextService,
        },
      })

      const updated = await tx.quoteRequest.update({
        where: { id: input.quoteId },
        data: {
          origin: nextOrigin,
          destination: nextDestination,
          service: nextService,
          ...(input.preferredDate !== undefined ? { preferredDate: input.preferredDate } : {}),
          ...(input.submit
            ? {
                status: "submitted",
                submittedAt: now,
              }
            : {}),
        },
        include: quoteInclude,
      })

      if (input.submit) {
        await tx.outboxEvent.create({
          data: {
            eventType: QUOTES_EVENT_TYPES.NOTIFY_QUOTE_SUBMITTED,
            aggregateType: "quote_request",
            aggregateId: updated.id,
            payload: {
              quoteId: updated.id,
              reference: updated.reference,
              origin: updated.origin,
              destination: updated.destination,
              service: updated.service,
              companyLabel: updated.company?.name ?? existing.company_id ?? "Customer",
            },
          },
        })
      }

      await tx.auditEvent.create({
        data: {
          companyId: existing.company_id,
          actorId: input.actorId,
          action: input.submit ? "quotes.submitted" : "quotes.draft_updated",
          resourceType: "quote_request",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: { reference: updated.reference },
        },
      })

      if (scopeKey && input.requestHash) {
        await tx.idempotencyKey.upsert({
          where: { scopeKey },
          create: {
            scopeKey,
            requestHash: input.requestHash,
            statusCode: 200,
            responseBody: { quoteId: updated.id },
            expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
          },
          update: {
            requestHash: input.requestHash,
            statusCode: 200,
            responseBody: { quoteId: updated.id },
            expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
          },
        })
      }

      return mapQuote(updated)
    })
  }

  async createQuoteVersionAtomic(input: {
    readonly rateRuleVersionId: string | null
    readonly quoteId: string
    readonly actorId: string
    readonly currency: string
    readonly totalAmountMinor: number
    readonly estimatedCarrierCostMinor: number
    readonly validUntil: Date
    readonly customerNote: string | null
    readonly internalNote: string | null
    readonly chargeLines: readonly ChargeLinePersistenceInput[]
    readonly requestId: string
  }): Promise<QuoteVersionInternal> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; status: QuoteRequestStatus; company_id: string | null }>
      >`
        SELECT id, status, company_id
        FROM quote_requests
        WHERE id = ${input.quoteId}::uuid
        FOR UPDATE
      `

      const quoteRow = locked[0]
      if (!quoteRow) {
        throw new NotFoundError("Quote request not found.")
      }
      assertVersionCreatable(quoteRow.status)

      const latest = await tx.quoteVersion.findFirst({
        where: { quoteRequestId: input.quoteId },
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true },
      })
      const nextVersionNumber = (latest?.versionNumber ?? 0) + 1

      const isLossMaking = isLossMakingVersion(
        input.totalAmountMinor,
        input.estimatedCarrierCostMinor,
      )

      const created = await tx.quoteVersion.create({
        data: {
          quoteRequestId: input.quoteId,
          versionNumber: nextVersionNumber,
          rateRuleVersionId: input.rateRuleVersionId,
          status: "draft",
          currency: input.currency,
          totalAmountMinor: input.totalAmountMinor,
          estimatedCarrierCostMinor: input.estimatedCarrierCostMinor,
          customerNote: input.customerNote,
          internalNote: input.internalNote,
          validUntil: input.validUntil,
          createdById: input.actorId,
          lossApprovalStatus: isLossMaking ? "pending" : "not_required",
          chargeLines: {
            create: input.chargeLines.map((line, index) => ({
              sortOrder: index + 1,
              label: line.label,
              category: line.category,
              amountMinor: line.amountMinor,
              estimatedCostMinor: line.estimatedCostMinor,
            })),
          },
        },
        include: { chargeLines: { orderBy: { sortOrder: "asc" } } },
      })

      if (quoteRow.status === "submitted") {
        await tx.quoteRequest.update({
          where: { id: input.quoteId },
          data: { status: "in_review" },
        })
      }

      await tx.auditEvent.create({
        data: {
          companyId: quoteRow.company_id,
          actorId: input.actorId,
          action: "quotes.version_created",
          resourceType: "quote_version",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            quoteRequestId: input.quoteId,
            versionNumber: created.versionNumber,
            rateRuleVersionId: input.rateRuleVersionId,
            currency: created.currency,
            totalAmountMinor: created.totalAmountMinor,
          },
        },
      })

      return mapVersion(created)
    })
  }

  async updateQuoteVersionAtomic(input: {
    readonly quoteId: string
    readonly versionId: string
    readonly actorId: string
    readonly currency?: string
    readonly totalAmountMinor?: number
    readonly estimatedCarrierCostMinor?: number
    readonly validUntil?: Date
    readonly customerNote?: string | null
    readonly internalNote?: string | null
    readonly chargeLines?: readonly ChargeLinePersistenceInput[]
    readonly requestId: string
  }): Promise<QuoteVersionInternal> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      // Always lock quote_requests before quote_versions to avoid AB-BA deadlocks with issue/accept.
      const lockedParent = await tx.$queryRaw<
        Array<{ status: QuoteRequestStatus; company_id: string | null }>
      >`
        SELECT status, company_id
        FROM quote_requests
        WHERE id = ${input.quoteId}::uuid
        FOR UPDATE
      `
      if (!lockedParent[0]) {
        throw new NotFoundError("Quote request not found.")
      }
      assertVersionCreatable(lockedParent[0].status)

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          status: QuoteVersionStatus
          quote_request_id: string
          total_amount_minor: number
          estimated_carrier_cost_minor: number
        }>
      >`
        SELECT id, status, quote_request_id, total_amount_minor, estimated_carrier_cost_minor
        FROM quote_versions
        WHERE id = ${input.versionId}::uuid
          AND quote_request_id = ${input.quoteId}::uuid
        FOR UPDATE
      `

      const versionRow = locked[0]
      if (!versionRow) {
        throw new NotFoundError("Quote version not found.")
      }

      assertQuoteVersionEditable(versionRow.status)

      if (input.chargeLines) {
        await tx.quoteChargeLine.deleteMany({ where: { quoteVersionId: input.versionId } })
        await tx.quoteChargeLine.createMany({
          data: input.chargeLines.map((line, index) => ({
            quoteVersionId: input.versionId,
            sortOrder: index + 1,
            label: line.label,
            category: line.category,
            amountMinor: line.amountMinor,
            estimatedCostMinor: line.estimatedCostMinor,
          })),
        })
      }

      const nextTotal = input.totalAmountMinor ?? versionRow.total_amount_minor
      const nextCost = input.estimatedCarrierCostMinor ?? versionRow.estimated_carrier_cost_minor
      const amountsChanged =
        input.chargeLines !== undefined ||
        input.totalAmountMinor !== undefined ||
        input.estimatedCarrierCostMinor !== undefined
      const nextLossMaking = isLossMakingVersion(nextTotal, nextCost)

      const updated = await tx.quoteVersion.update({
        where: { id: input.versionId },
        data: {
          ...(input.currency ? { currency: input.currency } : {}),
          ...(input.totalAmountMinor !== undefined
            ? { totalAmountMinor: input.totalAmountMinor }
            : {}),
          ...(input.estimatedCarrierCostMinor !== undefined
            ? { estimatedCarrierCostMinor: input.estimatedCarrierCostMinor }
            : {}),
          ...(input.validUntil ? { validUntil: input.validUntil } : {}),
          ...(input.customerNote !== undefined ? { customerNote: input.customerNote } : {}),
          ...(input.internalNote !== undefined ? { internalNote: input.internalNote } : {}),
          ...(amountsChanged || Boolean(input.currency) ? { rateRuleVersionId: null } : {}),
          ...(amountsChanged
            ? {
                lossApprovalStatus: nextLossMaking ? "pending" : "not_required",
                lossApprovalReason: null,
                lossApprovedById: null,
                lossApprovedAt: null,
              }
            : {}),
        },
        include: { chargeLines: { orderBy: { sortOrder: "asc" } } },
      })

      await tx.auditEvent.create({
        data: {
          companyId: lockedParent[0].company_id,
          actorId: input.actorId,
          action: "quotes.version_updated",
          resourceType: "quote_version",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: {
            quoteRequestId: input.quoteId,
            versionNumber: updated.versionNumber,
            totalAmountMinor: updated.totalAmountMinor,
          },
        },
      })

      return mapVersion(updated)
    })
  }

  async approveQuoteVersionLossAtomic(input: {
    readonly quoteId: string
    readonly versionId: string
    readonly approverId: string
    readonly reason: string
    readonly requestId: string
  }): Promise<QuoteVersionInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const lockedParent = await tx.$queryRaw<
        Array<{ status: QuoteRequestStatus; company_id: string | null }>
      >`
        SELECT status, company_id
        FROM quote_requests
        WHERE id = ${input.quoteId}::uuid
        FOR UPDATE
      `
      if (!lockedParent[0]) {
        throw new NotFoundError("Quote request not found.")
      }
      assertVersionCreatable(lockedParent[0].status)

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          status: QuoteVersionStatus
          total_amount_minor: number
          estimated_carrier_cost_minor: number
          created_by_id: string
        }>
      >`
        SELECT id, status, total_amount_minor, estimated_carrier_cost_minor, created_by_id
        FROM quote_versions
        WHERE id = ${input.versionId}::uuid
          AND quote_request_id = ${input.quoteId}::uuid
        FOR UPDATE
      `

      const versionRow = locked[0]
      if (!versionRow) {
        throw new NotFoundError("Quote version not found.")
      }

      assertQuoteVersionEditable(versionRow.status)
      if (
        !isLossMakingVersion(versionRow.total_amount_minor, versionRow.estimated_carrier_cost_minor)
      ) {
        throw new ConflictError(
          "Only loss-making quote versions require finance loss approval.",
          "loss_approval_not_required",
        )
      }
      if (versionRow.created_by_id === input.approverId) {
        throw new AuthorizationError(
          "An independent finance approver different from the quote preparer is required.",
          "self_approval_forbidden",
        )
      }

      const updated = await tx.quoteVersion.update({
        where: { id: input.versionId },
        data: {
          lossApprovalStatus: "approved",
          lossApprovalReason: input.reason,
          lossApprovedById: input.approverId,
          lossApprovedAt: now,
        },
        include: { chargeLines: { orderBy: { sortOrder: "asc" } } },
      })

      await tx.auditEvent.create({
        data: {
          companyId: lockedParent[0].company_id,
          actorId: input.approverId,
          action: "quotes.loss_approved",
          resourceType: "quote_version",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: {
            quoteRequestId: input.quoteId,
            versionNumber: updated.versionNumber,
            totalAmountMinor: updated.totalAmountMinor,
            estimatedCarrierCostMinor: updated.estimatedCarrierCostMinor,
            reason: input.reason,
          },
        },
      })

      return mapVersion(updated)
    })
  }

  async issueQuoteVersionAtomic(input: {
    readonly quoteId: string
    readonly versionId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<{
    readonly quote: QuoteRequestInternal
    readonly issuedVersion: QuoteVersionInternal
    readonly customerEmail: string | null
  }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const lockedQuote = await tx.$queryRaw<
        Array<{ id: string; status: QuoteRequestStatus; company_id: string | null }>
      >`
        SELECT id, status, company_id
        FROM quote_requests
        WHERE id = ${input.quoteId}::uuid
        FOR UPDATE
      `

      const quoteRow = lockedQuote[0]
      if (!quoteRow) {
        throw new NotFoundError("Quote request not found.")
      }

      const lockedVersion = await tx.$queryRaw<
        Array<{
          id: string
          status: QuoteVersionStatus
          total_amount_minor: number
          estimated_carrier_cost_minor: number
          loss_approval_status: LossApprovalStatus
          loss_approved_by_id: string | null
          valid_until: Date
        }>
      >`
        SELECT id, status, total_amount_minor, estimated_carrier_cost_minor,
               loss_approval_status, loss_approved_by_id, valid_until
        FROM quote_versions
        WHERE id = ${input.versionId}::uuid
          AND quote_request_id = ${input.quoteId}::uuid
        FOR UPDATE
      `

      const versionRow = lockedVersion[0]
      if (!versionRow) {
        throw new NotFoundError("Quote version not found.")
      }

      assertVersionIssuable({
        quoteStatus: quoteRow.status,
        versionStatus: versionRow.status,
        totalAmountMinor: versionRow.total_amount_minor,
        estimatedCarrierCostMinor: versionRow.estimated_carrier_cost_minor,
        lossApprovalStatus: versionRow.loss_approval_status,
        lossApprovedById: versionRow.loss_approved_by_id,
        issuerUserId: input.actorId,
        validUntil: versionRow.valid_until,
        now,
      })

      await tx.quoteVersion.updateMany({
        where: {
          quoteRequestId: input.quoteId,
          status: "issued",
          NOT: { id: input.versionId },
        },
        data: {
          status: "superseded",
          supersededAt: now,
        },
      })

      const issuedVersion = await tx.quoteVersion.update({
        where: { id: input.versionId },
        data: {
          status: "issued",
          issuedById: input.actorId,
          issuedAt: now,
        },
        include: { chargeLines: { orderBy: { sortOrder: "asc" } } },
      })

      const updatedQuote = await tx.quoteRequest.update({
        where: { id: input.quoteId },
        data: { status: "quoted" },
        include: {
          ...quoteInclude,
          company: {
            select: {
              name: true,
              primaryEmail: true,
              billingProfile: { select: { billingEmail: true } },
              memberships: {
                where: {
                  status: "active",
                  user: { deletedAt: null, staffRole: "none" },
                },
                orderBy: { createdAt: "asc" },
                select: {
                  role: true,
                  user: { select: { id: true, email: true } },
                },
              },
            },
          },
          createdBy: { select: { email: true, staffRole: true, deletedAt: true } },
        },
      })

      // Restrict company quote recipients to active company contacts/members so former members
      // or operations creators never receive offer notifications.
      const activeNonStaffCreatorEmail = updatedQuote.company
        ? (updatedQuote.company.memberships.find((m) => m.user.id === updatedQuote.createdById)
            ?.user.email ?? null)
        : updatedQuote.createdBy &&
            updatedQuote.createdBy.staffRole === "none" &&
            updatedQuote.createdBy.deletedAt === null
          ? updatedQuote.createdBy.email
          : null
      const activeCustomerAdminEmail =
        updatedQuote.company?.memberships.find((m) => m.role === "customer_admin")?.user.email ??
        null
      const activeCustomerMemberEmail = updatedQuote.company?.memberships[0]?.user.email ?? null

      const customerEmail =
        updatedQuote.company?.primaryEmail ||
        updatedQuote.company?.billingProfile?.billingEmail ||
        activeNonStaffCreatorEmail ||
        activeCustomerAdminEmail ||
        activeCustomerMemberEmail ||
        (updatedQuote.companyId ? null : updatedQuote.guestEmail) ||
        null

      await tx.outboxEvent.create({
        data: {
          eventType: QUOTES_EVENT_TYPES.NOTIFY_QUOTE_ISSUED,
          aggregateType: "quote_request",
          aggregateId: updatedQuote.id,
          payload: {
            quoteId: updatedQuote.id,
            reference: updatedQuote.reference,
            origin: updatedQuote.origin,
            destination: updatedQuote.destination,
            versionNumber: issuedVersion.versionNumber,
            currency: issuedVersion.currency,
            totalAmountMinor: issuedVersion.totalAmountMinor,
            validUntil: issuedVersion.validUntil.toISOString(),
            customerEmail,
            companyName: updatedQuote.company?.name ?? "Customer",
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: quoteRow.company_id,
          actorId: input.actorId,
          action: "quotes.version_issued",
          resourceType: "quote_version",
          resourceId: issuedVersion.id,
          requestId: input.requestId,
          metadata: {
            quoteRequestId: updatedQuote.id,
            reference: updatedQuote.reference,
            versionNumber: issuedVersion.versionNumber,
            currency: issuedVersion.currency,
            totalAmountMinor: issuedVersion.totalAmountMinor,
          },
        },
      })

      return {
        quote: mapQuote(updatedQuote),
        issuedVersion: mapVersion(issuedVersion),
        customerEmail,
      }
    })
  }

  async acceptQuoteOfferAtomic(input: {
    readonly quoteId: string
    readonly companyId: string
    readonly versionId: string
    readonly actorId: string
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly requestId: string
  }): Promise<AcceptQuoteResult> {
    const prisma = getPrismaClient()
    const now = new Date()
    const scopeKey = `quote.accept:${input.companyId}:${input.quoteId}:${input.idempotencyKey}`

    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('idempotency'), hashtext(${scopeKey}))`
      const existingKeyRows = await tx.$queryRaw<
        Array<{
          id: string
          request_hash: string
          response_body: AcceptQuoteResult
          expires_at: Date
        }>
      >`
        SELECT id, request_hash, response_body, expires_at
        FROM idempotency_keys
        WHERE scope_key = ${scopeKey}
        FOR UPDATE
      `

      const existingKey = existingKeyRows[0]
      if (existingKey && existingKey.expires_at.getTime() > now.getTime()) {
        if (existingKey.request_hash !== input.requestHash) {
          throw new ConflictError(
            "Idempotency-Key was already used with a different quote acceptance payload.",
            "idempotency_key_mismatch",
          )
        }
        return {
          ...existingKey.response_body,
          idempotentReplay: true,
        }
      }

      const lockedQuote = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          company_id: string | null
          status: QuoteRequestStatus
          service: string
          origin: string
          destination: string
        }>
      >`
        SELECT id, reference, company_id, status, service, origin, destination
        FROM quote_requests
        WHERE id = ${input.quoteId}::uuid
        FOR UPDATE
      `

      const quoteRow = lockedQuote[0]
      if (!quoteRow) {
        throw new NotFoundError("Quote request not found.")
      }

      if (quoteRow.company_id !== input.companyId) {
        throw new AuthorizationError("You do not have permission to accept this quote.")
      }

      const lockedVersion = await tx.$queryRaw<
        Array<{
          id: string
          version_number: number
          status: QuoteVersionStatus
          currency: string
          total_amount_minor: number
          estimated_carrier_cost_minor: number
          valid_until: Date
        }>
      >`
        SELECT id, version_number, status, currency, total_amount_minor, estimated_carrier_cost_minor, valid_until
        FROM quote_versions
        WHERE id = ${input.versionId}::uuid
          AND quote_request_id = ${input.quoteId}::uuid
        FOR UPDATE
      `

      const versionRow = lockedVersion[0]
      if (!versionRow) {
        throw new NotFoundError("Quote version not found.")
      }

      assertQuoteAcceptable({
        quoteStatus: quoteRow.status,
        versionStatus: versionRow.status,
        validUntil: versionRow.valid_until,
        now,
      })

      const acceptance = await tx.quoteAcceptance.create({
        data: {
          quoteRequestId: quoteRow.id,
          quoteVersionId: versionRow.id,
          companyId: input.companyId,
          acceptedById: input.actorId,
          acceptedTotalMinor: versionRow.total_amount_minor,
          acceptedEstimatedCostMinor: versionRow.estimated_carrier_cost_minor,
          currency: versionRow.currency,
          acceptedAt: now,
        },
      })

      const booking = await tx.booking.create({
        data: {
          reference: generateReference("BK"),
          quoteRequestId: quoteRow.id,
          quoteAcceptanceId: acceptance.id,
          companyId: input.companyId,
          status: "awaiting_carrier_confirmation",
          service: quoteRow.service,
          origin: quoteRow.origin,
          destination: quoteRow.destination,
          currency: versionRow.currency,
          agreedSellingMinor: versionRow.total_amount_minor,
          estimatedCostMinor: versionRow.estimated_carrier_cost_minor,
        },
      })

      await tx.quoteVersion.update({
        where: { id: versionRow.id },
        data: { status: "accepted" },
      })

      await tx.quoteRequest.update({
        where: { id: quoteRow.id },
        data: {
          status: "accepted",
          acceptedAt: now,
        },
      })

      await tx.outboxEvent.create({
        data: {
          eventType: QUOTES_EVENT_TYPES.NOTIFY_QUOTE_ACCEPTED,
          aggregateType: "booking",
          aggregateId: booking.id,
          payload: {
            quoteId: quoteRow.id,
            quoteReference: quoteRow.reference,
            bookingId: booking.id,
            bookingReference: booking.reference,
            versionNumber: versionRow.version_number,
            currency: booking.currency,
            agreedSellingMinor: booking.agreedSellingMinor,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "quotes.offer_accepted",
          resourceType: "booking",
          resourceId: booking.id,
          requestId: input.requestId,
          metadata: {
            quoteRequestId: quoteRow.id,
            quoteVersionId: versionRow.id,
            bookingReference: booking.reference,
            status: booking.status,
          },
        },
      })

      const responseBody: AcceptQuoteResult = {
        bookingId: booking.id,
        reference: booking.reference,
        status: "awaiting_carrier_confirmation",
        quoteId: quoteRow.id,
        versionId: versionRow.id,
        currency: booking.currency,
        agreedSellingMinor: booking.agreedSellingMinor,
        idempotentReplay: false,
      }

      await tx.idempotencyKey.upsert({
        where: { scopeKey },
        create: {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: responseBody as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        },
        update: {
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: responseBody as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        },
      })

      return responseBody
    })
  }

  async getDashboardSummary(input: {
    readonly roleView: "customer" | "staff"
    readonly companyIds: readonly string[]
    readonly activeCompanyId: string | null
    readonly includeStaffQueues: boolean
  }): Promise<DashboardSummaryData> {
    await expireStaleQuotesNow()
    const prisma = getPrismaClient()
    const companyIds = [...input.companyIds]

    const [activeCompany, groupedCounts, recentQuotes, bookingCount, openInquiriesCount] =
      await Promise.all([
        input.activeCompanyId
          ? prisma.company.findUnique({
              where: { id: input.activeCompanyId },
              select: { name: true },
            })
          : Promise.resolve(null),
        companyIds.length > 0
          ? prisma.quoteRequest.groupBy({
              by: ["status"],
              where: { companyId: { in: companyIds } },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        companyIds.length > 0
          ? prisma.quoteRequest.findMany({
              where: { companyId: { in: companyIds } },
              include: quoteInclude,
              orderBy: { createdAt: "desc" },
              take: 6,
            })
          : Promise.resolve([] as QuoteRecordWithIncludes[]),
        companyIds.length > 0
          ? prisma.booking.count({
              where: {
                companyId: { in: companyIds },
                status: "awaiting_carrier_confirmation",
              },
            })
          : Promise.resolve(0),
        input.includeStaffQueues
          ? prisma.publicInquiry.count({
              where: { status: { in: ["received", "queued", "dispatched", "failed"] } },
            })
          : Promise.resolve(undefined),
      ])

    const countByStatus = new Map<string, number>()
    let totalQuotes = 0
    for (const row of groupedCounts) {
      countByStatus.set(row.status, row._count._all)
      totalQuotes += row._count._all
    }
    const pendingReviewQuotes =
      (countByStatus.get("submitted") ?? 0) + (countByStatus.get("in_review") ?? 0)
    const issuedOffers = countByStatus.get("quoted") ?? 0
    const acceptedQuotes = countByStatus.get("accepted") ?? 0

    return {
      roleView: input.roleView,
      activeCompanyId: input.activeCompanyId,
      activeCompanyName: activeCompany?.name ?? null,
      metrics: {
        totalQuotes,
        pendingReviewQuotes,
        issuedOffers,
        acceptedQuotes,
        bookingsAwaitingConfirmation: bookingCount,
        ...(openInquiriesCount !== undefined ? { openInquiries: openInquiriesCount } : {}),
        ...(input.roleView === "staff" ? { assignedCustomers: companyIds.length } : {}),
      },
      recentQuotes: recentQuotes.map(mapQuote),
    }
  }
}
