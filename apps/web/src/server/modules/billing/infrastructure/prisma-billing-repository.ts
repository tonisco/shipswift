import type { Prisma } from "@/generated/prisma/client"
import { getPrismaClient } from "@/server/infrastructure/prisma"

import { formatMinorAmount } from "../../../../contracts/money"
import { ConflictError, NotFoundError, ValidationError } from "../../identity/domain/errors"
import type { BillingListCursor, BillingRepository, InvoiceLineInput } from "../application/ports"
import {
  assertDistinctFinanceApprover,
  assertInvoiceDraftEditable,
  assertInvoiceIssuable,
  assertSettlementAllowed,
  BILLING_EVENT_TYPES,
  calculateClaimLossShare,
  claimAcceptanceDate,
  type ClaimInternal,
  type ClaimType,
  computeInvoiceAmounts,
  evaluateClaimIntakeEligibility,
  generateBillingReference,
  type InvoiceDisputeInternal,
  type InvoiceDisputeStatus,
  type InvoiceInternal,
  type InvoiceStatus,
  isSurchargeCustomerApproved,
  type LossPolicyView,
  type ReceiptView,
  type SettlementMethod,
  type SettlementView,
} from "../domain/billing"

const invoiceInclude = {
  company: { select: { name: true, primaryEmail: true } },
  shipment: {
    select: {
      reference: true,
      parties: {
        where: { active: true, role: "payer" as const },
        select: { companyId: true },
      },
    },
  },
  lines: { orderBy: [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }] },
  settlements: {
    include: { receipt: { select: { id: true, reference: true } } },
    orderBy: [{ settledAt: "desc" as const }],
  },
} satisfies Prisma.InvoiceInclude

type InvoiceWithIncludes = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>

const claimInclude = {
  company: { select: { name: true, primaryEmail: true } },
  shipment: {
    select: {
      reference: true,
      parties: {
        where: { active: true },
        select: { companyId: true },
      },
    },
  },
  messages: {
    include: { author: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" as const }],
  },
} satisfies Prisma.ClaimInclude

type ClaimWithIncludes = Prisma.ClaimGetPayload<{ include: typeof claimInclude }>

const disputeInclude = {
  company: { select: { name: true, primaryEmail: true } },
  invoice: {
    select: {
      invoiceNumber: true,
      shipment: {
        select: {
          parties: {
            where: { active: true, role: "payer" as const },
            select: { companyId: true },
          },
        },
      },
    },
  },
} satisfies Prisma.InvoiceDisputeInclude

type DisputeWithIncludes = Prisma.InvoiceDisputeGetPayload<{ include: typeof disputeInclude }>

function mapSettlement(
  s: Prisma.SettlementGetPayload<{
    include: { receipt: { select: { id: true; reference: true } } }
  }>,
): SettlementView {
  return {
    id: s.id,
    reference: s.reference,
    invoiceId: s.invoiceId,
    companyId: s.companyId,
    amountMinor: s.amountMinor,
    currency: s.currency,
    method: s.method,
    externalReference: s.externalReference,
    evidenceNotes: s.evidenceNotes,
    evidenceDocumentId: s.evidenceDocumentId,
    receiptId: s.receipt?.id ?? null,
    receiptReference: s.receipt?.reference ?? null,
    settledAt: s.settledAt,
    createdAt: s.createdAt,
  }
}

function mapInvoice(row: InvoiceWithIncludes): InvoiceInternal {
  return {
    id: row.id,
    issuingEntity: row.issuingEntity,
    invoiceNumber: row.invoiceNumber,
    companyId: row.companyId,
    companyName: row.company.name,
    shipmentId: row.shipmentId,
    shipmentReference: row.shipment?.reference ?? null,
    bookingId: row.bookingId,
    currency: row.currency,
    status: row.status,
    totalMinor: row.totalMinor,
    settledMinor: row.settledMinor,
    creditedMinor: row.creditedMinor,
    estimatedCarrierCostMinor: row.estimatedCarrierCostMinor,
    actualCarrierCostMinor: row.actualCarrierCostMinor,
    dueDate: row.dueDate,
    notes: row.notes,
    billingSnapshot:
      row.billingSnapshot && typeof row.billingSnapshot === "object"
        ? (row.billingSnapshot as Record<string, unknown>)
        : null,
    customerApprovalRequired: row.customerApprovalRequired,
    customerApprovedAt: row.customerApprovedAt,
    issuedAt: row.issuedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    activePayerCompanyIds: row.shipment?.parties.map((p) => p.companyId) ?? [],
    lines: row.lines.map((l) => ({
      id: l.id,
      invoiceId: l.invoiceId,
      sortOrder: l.sortOrder,
      kind: l.kind,
      description: l.description,
      quantity: l.quantity,
      unitAmountMinor: l.unitAmountMinor,
      amountMinor: l.amountMinor,
      isCustomerVisible: l.isCustomerVisible,
      evidenceNote: l.evidenceNote,
      evidenceDocumentId: l.evidenceDocumentId,
      preparedById: l.preparedById,
      approvedById: l.approvedById,
      approvedAt: l.approvedAt,
      createdAt: l.createdAt,
    })),
    settlements: row.settlements.map(mapSettlement),
  }
}

function mapReceipt(r: Prisma.ReceiptGetPayload<Record<string, never>>): ReceiptView {
  return {
    id: r.id,
    reference: r.reference,
    settlementId: r.settlementId,
    invoiceId: r.invoiceId,
    companyId: r.companyId,
    invoiceNumberSnapshot: r.invoiceNumberSnapshot,
    billingNameSnapshot: r.billingNameSnapshot,
    currency: r.currency,
    amountMinor: r.amountMinor,
    invoiceTotalMinorSnapshot: r.invoiceTotalMinorSnapshot,
    remainingBalanceMinorSnapshot: r.remainingBalanceMinorSnapshot,
    methodSnapshot: r.methodSnapshot,
    externalReferenceSnapshot: r.externalReferenceSnapshot,
    issuedAt: r.issuedAt,
    createdAt: r.createdAt,
  }
}

function mapClaim(c: ClaimWithIncludes): ClaimInternal {
  return {
    id: c.id,
    reference: c.reference,
    companyId: c.companyId,
    companyName: c.company.name,
    shipmentId: c.shipmentId,
    shipmentReference: c.shipment.reference,
    claimType: c.claimType,
    subject: c.subject,
    description: c.description,
    status: c.status,
    intakeEligibility: c.intakeEligibility,
    currency: c.currency,
    claimedLossMinor: c.claimedLossMinor,
    documentedRecoveryMinor: c.documentedRecoveryMinor,
    eligibleNetLossMinor: c.eligibleNetLossMinor,
    policyVersionId: c.policyVersionId,
    policyPercentage: c.policyPercentage !== null ? Number(c.policyPercentage) : null,
    calculatedCompanyShareMinor: c.calculatedCompanyShareMinor,
    assessmentReason: c.assessmentReason,
    assessedById: c.assessedById,
    assessedAt: c.assessedAt,
    decisionReason: c.decisionReason,
    approvedById: c.approvedById,
    approvedAt: c.approvedAt,
    settledMinor: c.settledMinor,
    settledAt: c.settledAt,
    settlementReference: c.settlementReference,
    shipmentPartyCompanyIds: c.shipment.parties.map((p) => p.companyId),
    messages: c.messages.map((m) => ({
      id: m.id,
      claimId: m.claimId,
      authorId: m.authorId,
      authorName: m.author.name,
      isInternal: m.isInternal,
      body: m.body,
      createdAt: m.createdAt,
    })),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }
}

function mapDispute(d: DisputeWithIncludes): InvoiceDisputeInternal {
  return {
    id: d.id,
    reference: d.reference,
    invoiceId: d.invoiceId,
    invoiceNumber: d.invoice.invoiceNumber,
    companyId: d.companyId,
    companyName: d.company.name,
    questionedAmountMinor: d.questionedAmountMinor,
    currency: d.currency,
    reason: d.reason,
    status: d.status,
    decisionNote: d.decisionNote,
    adjustmentMinor: d.adjustmentMinor,
    preparedById: d.preparedById,
    approvedById: d.approvedById,
    decidedAt: d.decidedAt,
    activePayerCompanyIds: d.invoice.shipment?.parties.map((p) => p.companyId) ?? [],
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  }
}

async function lockAndCheckIdempotency<T>(
  tx: Prisma.TransactionClient,
  scopeKey: string,
  requestHash: string,
  now: Date,
): Promise<T | null> {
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

async function resolveCompanyBillingRecipient(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<{
  readonly email: string | null
  readonly billingName: string
  readonly userIds: string[]
}> {
  const [company, billingProfile, members] = await Promise.all([
    tx.company.findUnique({
      where: { id: companyId },
      select: { name: true, primaryEmail: true },
    }),
    tx.billingProfile.findUnique({
      where: { companyId },
      select: { billingName: true, billingEmail: true },
    }),
    tx.companyMembership.findMany({
      where: { companyId, status: "active" },
      select: { userId: true },
    }),
  ])
  return {
    email: billingProfile?.billingEmail ?? company?.primaryEmail ?? null,
    billingName: billingProfile?.billingName ?? company?.name ?? "Customer",
    userIds: members.map((m) => m.userId),
  }
}

export class PrismaBillingRepository implements BillingRepository {
  async createInvoiceAtomic(input: {
    readonly invoiceNumber: string
    readonly companyId: string
    readonly shipmentId: string | null
    readonly bookingId: string | null
    readonly currency: string
    readonly dueDate: Date
    readonly notes: string | null
    readonly estimatedCarrierCostMinor?: number
    readonly lines: readonly InvoiceLineInput[]
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly invoice: InvoiceInternal; readonly idempotentReplay: boolean }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `invoice.create:${input.companyId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{ readonly invoiceId: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          const existing = await tx.invoice.findUniqueOrThrow({
            where: { id: cached.invoiceId },
            include: invoiceInclude,
          })
          return { invoice: mapInvoice(existing), idempotentReplay: true }
        }
      }

      let resolvedBookingId = input.bookingId
      let estimatedCarrierCostMinor = input.estimatedCarrierCostMinor ?? 0

      if (input.shipmentId) {
        const shipment = await tx.shipment.findUnique({
          where: { id: input.shipmentId },
          select: {
            companyId: true,
            bookingId: true,
            booking: { select: { estimatedCostMinor: true } },
          },
        })
        if (!shipment || shipment.companyId !== input.companyId) {
          throw new NotFoundError("Shipment not found for this customer company.")
        }
        if (!resolvedBookingId) resolvedBookingId = shipment.bookingId
        if (input.estimatedCarrierCostMinor === undefined) {
          estimatedCarrierCostMinor = shipment.booking.estimatedCostMinor
        }
      }

      const computed = computeInvoiceAmounts({
        lines: input.lines.map((l) => ({
          kind: l.kind,
          quantity: l.quantity,
          unitAmountMinor: l.unitAmountMinor,
          isApproved: true,
        })),
        settledMinor: 0,
      })

      const created = await tx.invoice.create({
        data: {
          issuingEntity: "ShipSwift",
          invoiceNumber: input.invoiceNumber,
          companyId: input.companyId,
          shipmentId: input.shipmentId,
          bookingId: resolvedBookingId,
          currency: input.currency,
          status: "draft",
          totalMinor: computed.totalMinor,
          settledMinor: 0,
          creditedMinor: computed.creditedMinor,
          estimatedCarrierCostMinor,
          actualCarrierCostMinor: computed.actualCarrierCostMinor,
          dueDate: input.dueDate,
          notes: input.notes,
          createdById: input.actorId,
          lines: {
            create: input.lines.map((l, idx) => ({
              sortOrder: idx + 1,
              kind: l.kind,
              description: l.description.trim(),
              quantity: l.quantity,
              unitAmountMinor: l.unitAmountMinor,
              amountMinor: l.quantity * l.unitAmountMinor,
              isCustomerVisible: l.kind !== "carrier_cost",
              evidenceNote: l.evidenceNote?.trim() || null,
              evidenceDocumentId: l.evidenceDocumentId ?? null,
              preparedById: input.actorId,
              approvedById: input.actorId,
              approvedAt: now,
            })),
          },
        },
        include: invoiceInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "billing.invoice_created",
          resourceType: "invoice",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            invoiceNumber: created.invoiceNumber,
            totalMinor: created.totalMinor,
            currency: created.currency,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: { invoiceId: created.id },
          now,
        })
      }

      return { invoice: mapInvoice(created), idempotentReplay: false }
    })
  }

  async listInvoicesForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly status?: InvoiceStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{ readonly items: readonly InvoiceInternal[]; readonly nextCursor: string | null }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }
    const companyIds = [...input.companyIds]

    const rows = await prisma.invoice.findMany({
      where: {
        ...(input.isStaff
          ? { companyId: { in: companyIds } }
          : {
              status: { not: "draft" },
              OR: [
                { companyId: { in: companyIds } },
                {
                  shipment: {
                    parties: {
                      some: { companyId: { in: companyIds }, active: true, role: "payer" },
                    },
                  },
                },
              ],
            }),
        ...(input.status ? { status: input.status } : {}),
        ...(input.search ? { invoiceNumber: { contains: input.search, mode: "insensitive" } } : {}),
        ...(input.cursor
          ? {
              OR: [
                { createdAt: { lt: input.cursor.createdAt } },
                { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
              ],
            }
          : {}),
      },
      include: invoiceInclude,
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

    return { items: pageRows.map(mapInvoice), nextCursor }
  }

  async findInvoiceById(invoiceId: string): Promise<InvoiceInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: invoiceInclude,
    })
    return row ? mapInvoice(row) : null
  }

  async updateDraftInvoiceAtomic(input: {
    readonly invoiceId: string
    readonly dueDate?: Date
    readonly notes?: string | null
    readonly currency?: string
    readonly lines?: readonly InvoiceLineInput[]
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; company_id: string; status: InvoiceStatus }>
      >`
        SELECT id, company_id, status
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")
      assertInvoiceDraftEditable(row.status)

      let computedTotals: {
        readonly totalMinor: number
        readonly creditedMinor: number
        readonly actualCarrierCostMinor: number
      } | null = null

      if (input.lines) {
        await tx.invoiceLine.deleteMany({ where: { invoiceId: row.id } })
        await tx.invoiceLine.createMany({
          data: input.lines.map((l, idx) => ({
            invoiceId: row.id,
            sortOrder: idx + 1,
            kind: l.kind,
            description: l.description.trim(),
            quantity: l.quantity,
            unitAmountMinor: l.unitAmountMinor,
            amountMinor: l.quantity * l.unitAmountMinor,
            isCustomerVisible: l.kind !== "carrier_cost",
            evidenceNote: l.evidenceNote?.trim() || null,
            evidenceDocumentId: l.evidenceDocumentId ?? null,
            preparedById: input.actorId,
            approvedById: input.actorId,
            approvedAt: now,
          })),
        })
        computedTotals = computeInvoiceAmounts({
          lines: input.lines.map((l) => ({
            kind: l.kind,
            quantity: l.quantity,
            unitAmountMinor: l.unitAmountMinor,
            isApproved: true,
          })),
          settledMinor: 0,
        })
      }

      const updated = await tx.invoice.update({
        where: { id: row.id },
        data: {
          ...(input.dueDate ? { dueDate: input.dueDate } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.currency ? { currency: input.currency } : {}),
          ...(computedTotals
            ? {
                totalMinor: computedTotals.totalMinor,
                creditedMinor: computedTotals.creditedMinor,
                actualCarrierCostMinor: computedTotals.actualCarrierCostMinor,
              }
            : {}),
        },
        include: invoiceInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.invoice_draft_updated",
          resourceType: "invoice",
          resourceId: row.id,
          requestId: input.requestId,
        },
      })

      return mapInvoice(updated)
    })
  }

  async addCarrierCostLinesAtomic(input: {
    readonly invoiceId: string
    readonly lines: readonly InvoiceLineInput[]
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; company_id: string; status: InvoiceStatus }>
      >`
        SELECT id, company_id, status
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")
      if (row.status === "void") {
        throw new ConflictError("Cannot reconcile carrier bills on a void invoice.", "invoice_void")
      }

      const existingLines = await tx.invoiceLine.findMany({
        where: { invoiceId: row.id },
        orderBy: [{ sortOrder: "desc" }],
        take: 1,
      })
      const startOrder = (existingLines[0]?.sortOrder ?? 0) + 1

      await tx.invoiceLine.createMany({
        data: input.lines.map((l, idx) => ({
          invoiceId: row.id,
          sortOrder: startOrder + idx,
          kind: "carrier_cost",
          description: l.description.trim(),
          quantity: l.quantity,
          unitAmountMinor: l.unitAmountMinor,
          amountMinor: l.quantity * l.unitAmountMinor,
          isCustomerVisible: false,
          evidenceNote: l.evidenceNote?.trim() || null,
          evidenceDocumentId: l.evidenceDocumentId ?? null,
          preparedById: input.actorId,
          approvedById: input.actorId,
          approvedAt: now,
        })),
      })

      const allLines = await tx.invoiceLine.findMany({ where: { invoiceId: row.id } })
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: row.id } })
      const recomputed = computeInvoiceAmounts({
        lines: allLines.map((l) => ({
          kind: l.kind,
          quantity: l.quantity,
          unitAmountMinor: l.unitAmountMinor,
          isApproved: l.kind === "customer_charge" || l.approvedAt !== null,
        })),
        settledMinor: inv.settledMinor,
      })

      const updated = await tx.invoice.update({
        where: { id: row.id },
        data: { actualCarrierCostMinor: recomputed.actualCarrierCostMinor },
        include: invoiceInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.carrier_costs_reconciled",
          resourceType: "invoice",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: { actualCarrierCostMinor: recomputed.actualCarrierCostMinor },
        },
      })

      return mapInvoice(updated)
    })
  }

  async proposeCustomerAdjustmentLineAtomic(input: {
    readonly invoiceId: string
    readonly line: InvoiceLineInput
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; company_id: string; status: InvoiceStatus }>
      >`
        SELECT id, company_id, status
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")
      if (row.status === "draft" || row.status === "void") {
        throw new ConflictError(
          "Post-issue adjustments apply only to issued invoices.",
          "invoice_not_issued",
        )
      }

      const kind = input.line.kind === "credit" ? "credit" : "surcharge"
      const lastLine = await tx.invoiceLine.findFirst({
        where: { invoiceId: row.id },
        orderBy: [{ sortOrder: "desc" }],
      })

      const createdLine = await tx.invoiceLine.create({
        data: {
          invoiceId: row.id,
          sortOrder: (lastLine?.sortOrder ?? 0) + 1,
          kind,
          description: input.line.description.trim(),
          quantity: input.line.quantity,
          unitAmountMinor: input.line.unitAmountMinor,
          amountMinor: input.line.quantity * input.line.unitAmountMinor,
          isCustomerVisible: true,
          evidenceNote: input.line.evidenceNote?.trim() || null,
          evidenceDocumentId: input.line.evidenceDocumentId ?? null,
          preparedById: input.actorId,
          approvedById: null,
          approvedAt: null,
        },
      })

      const updated = await tx.invoice.update({
        where: { id: row.id },
        data: kind === "surcharge" ? { customerApprovalRequired: true } : {},
        include: invoiceInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.invoice_adjustment_proposed",
          resourceType: "invoice",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: { lineId: createdLine.id, kind, amountMinor: createdLine.amountMinor },
        },
      })

      return mapInvoice(updated)
    })
  }

  async approveAdjustmentLineAtomic(input: {
    readonly invoiceId: string
    readonly lineId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string
          company_id: string
          settled_minor: number
          status: InvoiceStatus
          customer_approval_required: boolean
          customer_approved_at: Date | null
        }>
      >`
        SELECT id, company_id, settled_minor, status, customer_approval_required, customer_approved_at
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")
      if (row.status === "draft" || row.status === "void") {
        throw new ConflictError(
          "Post-issue adjustments apply only to issued invoices.",
          "invoice_not_issued",
        )
      }

      const line = await tx.invoiceLine.findUnique({ where: { id: input.lineId } })
      if (!line || line.invoiceId !== row.id) {
        throw new NotFoundError("Adjustment line not found on this invoice.")
      }
      if (line.approvedAt !== null) {
        throw new ConflictError(
          "This adjustment line is already approved.",
          "line_already_approved",
        )
      }

      assertDistinctFinanceApprover({
        preparedById: line.preparedById,
        approverId: input.actorId,
        actionLabel: "invoice adjustment",
      })

      const isSurcharge = line.kind === "surcharge"
      const effectiveApprovedAt =
        isSurcharge &&
        row.customer_approved_at &&
        now.getTime() <= row.customer_approved_at.getTime()
          ? new Date(row.customer_approved_at.getTime() + 1)
          : now
      const nextCustomerApprovalRequired = row.customer_approval_required || isSurcharge

      await tx.invoiceLine.update({
        where: { id: line.id },
        data: { approvedById: input.actorId, approvedAt: effectiveApprovedAt },
      })

      const allLines = await tx.invoiceLine.findMany({ where: { invoiceId: row.id } })
      const recomputed = computeInvoiceAmounts({
        lines: allLines.map((l) => ({
          kind: l.kind,
          quantity: l.quantity,
          unitAmountMinor: l.unitAmountMinor,
          isApproved: l.kind === "customer_charge" || l.approvedAt !== null,
          approvedAt: l.approvedAt,
        })),
        settledMinor: row.settled_minor,
        customerApprovalContext: {
          customerApprovalRequired: nextCustomerApprovalRequired,
          customerApprovedAt: row.customer_approved_at,
        },
      })

      const nextStatus: InvoiceStatus =
        recomputed.remainingBalanceMinor === 0
          ? "paid"
          : row.settled_minor > 0
            ? "partially_paid"
            : "issued"

      const updated = await tx.invoice.update({
        where: { id: row.id },
        data: {
          totalMinor: recomputed.totalMinor,
          creditedMinor: recomputed.creditedMinor,
          status: nextStatus,
          ...(isSurcharge ? { customerApprovalRequired: true } : {}),
        },
        include: invoiceInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.invoice_adjustment_approved",
          resourceType: "invoice",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: { lineId: line.id, totalMinor: recomputed.totalMinor },
        },
      })

      return mapInvoice(updated)
    })
  }

  async customerApproveAdjustmentAtomic(input: {
    readonly invoiceId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal> {
    const prisma = getPrismaClient()
    const now = new Date()
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string
          company_id: string
          status: InvoiceStatus
          settled_minor: number
          customer_approval_required: boolean
          customer_approved_at: Date | null
        }>
      >`
        SELECT id, company_id, status, settled_minor, customer_approval_required, customer_approved_at
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")
      if (row.status === "draft" || row.status === "void") {
        throw new ConflictError(
          "Customer adjustment approval applies only to issued invoices.",
          "invoice_not_issued",
        )
      }
      if (!row.customer_approval_required) {
        throw new ConflictError(
          "No surcharge adjustment is currently awaiting customer approval.",
          "no_pending_customer_approval",
        )
      }

      const allLines = await tx.invoiceLine.findMany({ where: { invoiceId: row.id } })
      const pendingFinanceApprovedSurcharges = allLines.filter(
        (l) =>
          l.kind === "surcharge" &&
          l.approvedAt !== null &&
          !isSurchargeCustomerApproved(
            { kind: l.kind, approvedAt: l.approvedAt },
            {
              customerApprovalRequired: row.customer_approval_required,
              customerApprovedAt: row.customer_approved_at,
            },
          ),
      )
      if (pendingFinanceApprovedSurcharges.length === 0) {
        throw new ConflictError(
          "Finance must approve the proposed surcharge before customer confirmation.",
          "adjustment_pending_finance_approval",
        )
      }

      const maxApprovedMs = Math.max(
        now.getTime(),
        ...pendingFinanceApprovedSurcharges.map((l) => l.approvedAt!.getTime()),
      )
      const customerApprovedAt = new Date(maxApprovedMs)

      const recomputed = computeInvoiceAmounts({
        lines: allLines.map((l) => ({
          kind: l.kind,
          quantity: l.quantity,
          unitAmountMinor: l.unitAmountMinor,
          isApproved: l.kind === "customer_charge" || l.approvedAt !== null,
          approvedAt: l.approvedAt,
        })),
        settledMinor: row.settled_minor,
        customerApprovalContext: {
          customerApprovalRequired: false,
          customerApprovedAt,
        },
      })

      const nextStatus: InvoiceStatus =
        recomputed.remainingBalanceMinor === 0
          ? "paid"
          : row.settled_minor > 0
            ? "partially_paid"
            : "issued"

      const updated = await tx.invoice.update({
        where: { id: input.invoiceId },
        data: {
          totalMinor: recomputed.totalMinor,
          creditedMinor: recomputed.creditedMinor,
          status: nextStatus,
          customerApprovalRequired: false,
          customerApprovedById: input.actorId,
          customerApprovedAt,
        },
        include: invoiceInclude,
      })
      await tx.auditEvent.create({
        data: {
          companyId: updated.companyId,
          actorId: input.actorId,
          action: "billing.invoice_adjustment_customer_approved",
          resourceType: "invoice",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: { totalMinor: recomputed.totalMinor },
        },
      })
      return mapInvoice(updated)
    })
  }

  async issueInvoiceAtomic(input: {
    readonly invoiceId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; company_id: string; status: InvoiceStatus; total_minor: number }>
      >`
        SELECT id, company_id, status, total_minor
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")

      const lines = await tx.invoiceLine.findMany({ where: { invoiceId: row.id } })
      const hasCustomerLines = lines.some((l) => l.kind !== "carrier_cost" && l.amountMinor > 0)
      assertInvoiceIssuable({
        status: row.status,
        totalMinor: row.total_minor,
        hasCustomerLines,
      })

      const [billingProfile, company] = await Promise.all([
        tx.billingProfile.findUnique({ where: { companyId: row.company_id } }),
        tx.company.findUnique({ where: { id: row.company_id } }),
      ])

      const billingSnapshot = {
        billingName: billingProfile?.billingName ?? company?.name ?? "Customer",
        billingEmail: billingProfile?.billingEmail ?? company?.primaryEmail ?? null,
        taxId: billingProfile?.taxId ?? null,
        addressLine1: billingProfile?.addressLine1 ?? company?.addressLine1 ?? null,
        city: billingProfile?.city ?? company?.city ?? null,
        country: billingProfile?.country ?? company?.country ?? null,
        paymentTermsDays: billingProfile?.paymentTermsDays ?? 30,
      }

      const updated = await tx.invoice.update({
        where: { id: row.id },
        data: {
          status: "issued",
          billingSnapshot,
          issuedById: input.actorId,
          issuedAt: now,
        },
        include: invoiceInclude,
      })

      const recipient = await resolveCompanyBillingRecipient(tx, row.company_id)
      if (recipient.userIds.length > 0) {
        await tx.notification.createMany({
          data: recipient.userIds.map((userId) => ({
            userId,
            companyId: row.company_id,
            title: `Invoice ${updated.invoiceNumber} issued`,
            body: `Total ${formatMinorAmount(updated.currency, updated.totalMinor)} due ${updated.dueDate.toISOString().slice(0, 10)}.`,
            resourceType: "invoice",
            resourceId: updated.id,
            reference: updated.invoiceNumber,
          })),
        })
      }

      await tx.outboxEvent.create({
        data: {
          eventType: BILLING_EVENT_TYPES.NOTIFY_INVOICE_ISSUED,
          aggregateType: "invoice",
          aggregateId: updated.id,
          payload: {
            invoiceId: updated.id,
            invoiceNumber: updated.invoiceNumber,
            currency: updated.currency,
            totalMinor: updated.totalMinor,
            customerEmail: recipient.email,
            companyName: recipient.billingName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.invoice_issued",
          resourceType: "invoice",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: { invoiceNumber: updated.invoiceNumber, totalMinor: updated.totalMinor },
        },
      })

      return mapInvoice(updated)
    })
  }

  async recordSettlementAtomic(input: {
    readonly invoiceId: string
    readonly amountMinor: number
    readonly method: SettlementMethod
    readonly externalReference: string
    readonly settledAt: Date
    readonly evidenceNotes: string | null
    readonly evidenceDocumentId: string | null
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{
    readonly invoice: InvoiceInternal
    readonly settlement: SettlementView
    readonly receipt: ReceiptView
    readonly idempotentReplay: boolean
  }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `invoice.settlement:${input.invoiceId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{
          readonly settlementId: string
          readonly receiptId: string
        }>(tx, scopeKey, input.requestHash, now)
        if (cached) {
          const [inv, settlement, receipt] = await Promise.all([
            tx.invoice.findUniqueOrThrow({
              where: { id: input.invoiceId },
              include: invoiceInclude,
            }),
            tx.settlement.findUniqueOrThrow({
              where: { id: cached.settlementId },
              include: { receipt: { select: { id: true, reference: true } } },
            }),
            tx.receipt.findUniqueOrThrow({ where: { id: cached.receiptId } }),
          ])
          return {
            invoice: mapInvoice(inv),
            settlement: mapSettlement(settlement),
            receipt: mapReceipt(receipt),
            idempotentReplay: true,
          }
        }
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          company_id: string
          invoice_number: string
          currency: string
          status: InvoiceStatus
          total_minor: number
          settled_minor: number
          credited_minor: number
        }>
      >`
        SELECT id, company_id, invoice_number, currency, status, total_minor, settled_minor, credited_minor
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")

      const dupExt = await tx.settlement.findUnique({
        where: {
          invoiceId_externalReference: {
            invoiceId: row.id,
            externalReference: input.externalReference,
          },
        },
      })
      if (dupExt) {
        throw new ConflictError(
          `Settlement with external reference "${input.externalReference}" has already been recorded for this invoice.`,
          "duplicate_settlement_reference",
        )
      }

      const trimmedNotes = input.evidenceNotes?.trim() || null
      if ((!trimmedNotes || trimmedNotes.length < 2) && !input.evidenceDocumentId) {
        throw new ValidationError(
          "Provide verification notes (at least 2 characters) or attach a clean evidence document.",
          {
            evidenceNotes: [
              "Settlement verification notes or an uploaded evidence document is required.",
            ],
          },
        )
      }

      if (input.evidenceDocumentId) {
        const evidenceDoc = await tx.document.findUnique({
          where: { id: input.evidenceDocumentId },
          include: { versions: true },
        })
        if (!evidenceDoc || evidenceDoc.companyId !== row.company_id) {
          throw new NotFoundError("Settlement evidence document was not found for this company.")
        }
        if (evidenceDoc.invoiceId && evidenceDoc.invoiceId !== row.id) {
          throw new ConflictError(
            "Settlement evidence document belongs to a different invoice.",
            "settlement_evidence_wrong_invoice",
          )
        }
        const currentVer = evidenceDoc.versions.find(
          (v) => v.versionNumber === evidenceDoc.currentVersionNumber,
        )
        if (
          !currentVer ||
          currentVer.uploadStatus !== "uploaded" ||
          currentVer.scanStatus !== "clean"
        ) {
          throw new ConflictError(
            "Settlement evidence document must complete upload and pass malware scanning.",
            "settlement_evidence_not_clean",
          )
        }
      }

      const remainingBalance = Math.max(
        0,
        Math.max(0, row.total_minor - row.credited_minor) - row.settled_minor,
      )
      const { nextStatus, nextRemainingMinor } = assertSettlementAllowed({
        status: row.status,
        remainingBalanceMinor: remainingBalance,
        amountMinor: input.amountMinor,
      })

      const recipient = await resolveCompanyBillingRecipient(tx, row.company_id)

      const settlement = await tx.settlement.create({
        data: {
          reference: generateBillingReference("STL"),
          invoiceId: row.id,
          companyId: row.company_id,
          amountMinor: input.amountMinor,
          currency: row.currency,
          method: input.method,
          externalReference: input.externalReference,
          evidenceNotes: trimmedNotes,
          evidenceDocumentId: input.evidenceDocumentId,
          settledAt: input.settledAt,
          recordedById: input.actorId,
        },
      })

      const receipt = await tx.receipt.create({
        data: {
          reference: generateBillingReference("RCT"),
          settlementId: settlement.id,
          invoiceId: row.id,
          companyId: row.company_id,
          invoiceNumberSnapshot: row.invoice_number,
          billingNameSnapshot: recipient.billingName,
          currency: row.currency,
          amountMinor: input.amountMinor,
          invoiceTotalMinorSnapshot: row.total_minor,
          remainingBalanceMinorSnapshot: nextRemainingMinor,
          methodSnapshot: input.method,
          externalReferenceSnapshot: input.externalReference,
          issuedAt: now,
        },
      })

      const updatedInvoice = await tx.invoice.update({
        where: { id: row.id },
        data: {
          settledMinor: row.settled_minor + input.amountMinor,
          status: nextStatus,
        },
        include: invoiceInclude,
      })

      if (recipient.userIds.length > 0) {
        await tx.notification.createMany({
          data: recipient.userIds.map((userId) => ({
            userId,
            companyId: row.company_id,
            title: `Receipt ${receipt.reference} issued for ${row.invoice_number}`,
            body: `Verified settlement of ${formatMinorAmount(row.currency, input.amountMinor)}. Remaining balance: ${formatMinorAmount(row.currency, nextRemainingMinor)}.`,
            resourceType: "receipt",
            resourceId: receipt.id,
            reference: receipt.reference,
          })),
        })
      }

      await tx.outboxEvent.create({
        data: {
          eventType: BILLING_EVENT_TYPES.NOTIFY_SETTLEMENT_RECORDED,
          aggregateType: "invoice",
          aggregateId: row.id,
          payload: {
            invoiceId: row.id,
            invoiceNumber: row.invoice_number,
            receiptReference: receipt.reference,
            currency: row.currency,
            amountMinor: input.amountMinor,
            remainingBalanceMinor: nextRemainingMinor,
            customerEmail: recipient.email,
            companyName: recipient.billingName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.settlement_recorded",
          resourceType: "settlement",
          resourceId: settlement.id,
          requestId: input.requestId,
          metadata: {
            invoiceId: row.id,
            receiptId: receipt.id,
            receiptReference: receipt.reference,
            amountMinor: input.amountMinor,
            externalReference: input.externalReference,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: { settlementId: settlement.id, receiptId: receipt.id },
          now,
        })
      }

      const fullSettlement = await tx.settlement.findUniqueOrThrow({
        where: { id: settlement.id },
        include: { receipt: { select: { id: true, reference: true } } },
      })

      return {
        invoice: mapInvoice(updatedInvoice),
        settlement: mapSettlement(fullSettlement),
        receipt: mapReceipt(receipt),
        idempotentReplay: false,
      }
    })
  }

  async findReceiptById(receiptId: string): Promise<{
    readonly receipt: ReceiptView
    readonly activePayerCompanyIds: readonly string[]
  } | null> {
    const prisma = getPrismaClient()
    const row = await prisma.receipt.findUnique({
      where: { id: receiptId },
      include: {
        invoice: {
          select: {
            shipment: {
              select: {
                parties: {
                  where: { active: true, role: "payer" },
                  select: { companyId: true },
                },
              },
            },
          },
        },
      },
    })
    if (!row) return null
    return {
      receipt: mapReceipt(row),
      activePayerCompanyIds: row.invoice.shipment?.parties.map((p) => p.companyId) ?? [],
    }
  }

  async getActiveLossPolicy(): Promise<LossPolicyView | null> {
    const prisma = getPrismaClient()
    const row = await prisma.lossPolicy.findFirst({
      where: { active: true },
      orderBy: [{ version: "desc" }],
    })
    if (!row) return null
    return {
      id: row.id,
      version: row.version,
      companySharePercent: Number(row.companySharePercent),
      termsSummary: row.termsSummary,
      active: row.active,
      effectiveFrom: row.effectiveFrom,
      approvedAt: row.approvedAt,
    }
  }

  async createLossPolicyAtomic(input: {
    readonly companySharePercent: number
    readonly termsSummary: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<LossPolicyView> {
    const prisma = getPrismaClient()
    const now = new Date()
    return prisma.$transaction(async (tx) => {
      const latest = await tx.lossPolicy.findFirst({
        orderBy: [{ version: "desc" }],
        select: { version: true },
      })
      await tx.lossPolicy.updateMany({ where: { active: true }, data: { active: false } })
      const created = await tx.lossPolicy.create({
        data: {
          version: (latest?.version ?? 0) + 1,
          companySharePercent: input.companySharePercent,
          termsSummary: input.termsSummary,
          active: true,
          effectiveFrom: now,
          approvedById: input.actorId,
          approvedAt: now,
        },
      })
      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "billing.loss_policy_activated",
          resourceType: "loss_policy",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: { version: created.version, companySharePercent: input.companySharePercent },
        },
      })
      return {
        id: created.id,
        version: created.version,
        companySharePercent: Number(created.companySharePercent),
        termsSummary: created.termsSummary,
        active: created.active,
        effectiveFrom: created.effectiveFrom,
        approvedAt: created.approvedAt,
      }
    })
  }

  async createClaimAtomic(input: {
    readonly companyId: string
    readonly shipmentId: string
    readonly claimType: ClaimType
    readonly subject: string
    readonly description: string
    readonly claimedLossMinor: number
    readonly currency: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly claim: ClaimInternal; readonly idempotentReplay: boolean }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `claim.create:${input.companyId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{ readonly claimId: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          const existing = await tx.claim.findUniqueOrThrow({
            where: { id: cached.claimId },
            include: claimInclude,
          })
          return { claim: mapClaim(existing), idempotentReplay: true }
        }
      }

      const shipment = await tx.shipment.findUnique({
        where: { id: input.shipmentId },
        include: {
          parties: { where: { active: true }, select: { companyId: true } },
          intakeInspections: {
            select: { outcome: true },
            orderBy: [{ inspectedAt: "desc" }, { createdAt: "desc" }],
          },
          cargoInvoices: { select: { status: true } },
        },
      })
      if (!shipment) {
        throw new NotFoundError("Shipment not found.")
      }
      const isCompanyOrParty =
        shipment.companyId === input.companyId ||
        shipment.parties.some((p) => p.companyId === input.companyId)
      if (!isCompanyOrParty) {
        throw new NotFoundError("Shipment not found for this company.")
      }

      const outcomes: Array<"accepted_at_intake" | "rejected_at_intake"> =
        shipment.intakeInspections.map((i) => i.outcome)
      if (shipment.cargoInvoices.some((ci) => ci.status === "rejected_at_intake")) {
        outcomes.push("rejected_at_intake")
      }
      const uninspectedSubmittedCount = shipment.cargoInvoices.filter(
        (ci) => ci.status === "submitted",
      ).length
      const intakeEligibility = evaluateClaimIntakeEligibility(outcomes, {
        uninspectedSubmittedCount,
      })

      const created = await tx.claim.create({
        data: {
          reference: generateBillingReference("CLM"),
          companyId: input.companyId,
          shipmentId: shipment.id,
          claimType: input.claimType,
          subject: input.subject,
          description: input.description,
          status: "open",
          intakeEligibility,
          currency: input.currency,
          claimedLossMinor: input.claimedLossMinor,
          createdById: input.actorId,
          messages: {
            create: {
              authorId: input.actorId,
              isInternal: false,
              body: input.description,
            },
          },
        },
        include: claimInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "billing.claim_created",
          resourceType: "claim",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            reference: created.reference,
            shipmentId: shipment.id,
            intakeEligibility,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: { claimId: created.id },
          now,
        })
      }

      return { claim: mapClaim(created), idempotentReplay: false }
    })
  }

  async listClaimsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{ readonly items: readonly ClaimInternal[]; readonly nextCursor: string | null }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }
    const companyIds = [...input.companyIds]

    const rows = await prisma.claim.findMany({
      where: {
        ...(input.isStaff
          ? { companyId: { in: companyIds } }
          : {
              OR: [
                { companyId: { in: companyIds } },
                {
                  shipment: {
                    parties: { some: { companyId: { in: companyIds }, active: true } },
                  },
                },
              ],
            }),
        ...(input.cursor
          ? {
              OR: [
                { createdAt: { lt: input.cursor.createdAt } },
                { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
              ],
            }
          : {}),
      },
      include: claimInclude,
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

    return { items: pageRows.map(mapClaim), nextCursor }
  }

  async findClaimById(claimId: string): Promise<ClaimInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.claim.findUnique({
      where: { id: claimId },
      include: claimInclude,
    })
    return row ? mapClaim(row) : null
  }

  async addClaimMessageAtomic(input: {
    readonly claimId: string
    readonly body: string
    readonly isInternal: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<ClaimInternal> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const claim = await tx.claim.findUnique({ where: { id: input.claimId } })
      if (!claim) throw new NotFoundError("Claim not found.")

      await tx.claimMessage.create({
        data: {
          claimId: claim.id,
          authorId: input.actorId,
          isInternal: input.isInternal,
          body: input.body,
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: claim.companyId,
          actorId: input.actorId,
          action: "billing.claim_message_added",
          resourceType: "claim",
          resourceId: claim.id,
          requestId: input.requestId,
          metadata: { isInternal: input.isInternal },
        },
      })

      const refreshed = await tx.claim.findUniqueOrThrow({
        where: { id: claim.id },
        include: claimInclude,
      })
      return mapClaim(refreshed)
    })
  }

  async operationalReviewClaimAtomic(input: {
    readonly claimId: string
    readonly status: "under_review" | "more_info_needed"
    readonly note: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<ClaimInternal> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; company_id: string; status: string }>>`
        SELECT id, company_id, status FROM claims WHERE id = ${input.claimId}::uuid FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Claim not found.")
      if (row.status === "settled" || row.status === "approved" || row.status === "declined") {
        throw new ConflictError(
          "Finalized claims cannot return to operational review.",
          "claim_closed",
        )
      }

      await tx.claimMessage.create({
        data: {
          claimId: row.id,
          authorId: input.actorId,
          isInternal: false,
          body: input.note,
        },
      })

      const updated = await tx.claim.update({
        where: { id: row.id },
        data: { status: input.status, decisionReason: input.note },
        include: claimInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.claim_operational_review",
          resourceType: "claim",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: { status: input.status },
        },
      })

      return mapClaim(updated)
    })
  }

  async prepareClaimAssessmentAtomic(input: {
    readonly claimId: string
    readonly claimedLossMinor: number
    readonly documentedRecoveryMinor: number
    readonly assessmentReason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly claim: ClaimInternal; readonly idempotentReplay: boolean }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `claim.assess:${input.claimId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{ readonly claimId: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          const existing = await tx.claim.findUniqueOrThrow({
            where: { id: cached.claimId },
            include: claimInclude,
          })
          return { claim: mapClaim(existing), idempotentReplay: true }
        }
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          company_id: string
          shipment_id: string
          claim_type: ClaimType
          status: string
        }>
      >`
        SELECT id, company_id, shipment_id, claim_type, status
        FROM claims
        WHERE id = ${input.claimId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Claim not found.")
      if (row.status === "approved" || row.status === "settled" || row.status === "declined") {
        throw new ConflictError(
          "Claim decision has already been finalized.",
          "claim_already_decided",
        )
      }

      const [inspections, cargoInvoices] = await Promise.all([
        tx.intakeInspection.findMany({
          where: { shipmentId: row.shipment_id },
          select: { cargoInvoiceId: true, outcome: true, inspectedAt: true },
        }),
        tx.cargoInvoice.findMany({
          where: { shipmentId: row.shipment_id },
          select: { id: true, status: true, replacesInvoiceId: true },
        }),
      ])
      const replacement = cargoInvoices.find((invoice) => invoice.replacesInvoiceId !== null)
      const acceptanceAt = claimAcceptanceDate(inspections, replacement?.id ?? null)
      const outcomes: Array<"accepted_at_intake" | "rejected_at_intake"> = []
      if (acceptanceAt) outcomes.push("accepted_at_intake")
      if (inspections.some((inspection) => inspection.outcome === "rejected_at_intake")) {
        outcomes.push("rejected_at_intake")
      }
      if (cargoInvoices.some((ci) => ci.status === "rejected_at_intake")) {
        outcomes.push("rejected_at_intake")
      }
      const uninspectedSubmittedCount = cargoInvoices.filter(
        (ci) => ci.status === "submitted",
      ).length
      const intakeEligibility = evaluateClaimIntakeEligibility(outcomes, {
        uninspectedSubmittedCount,
      })
      const policy = acceptanceAt
        ? await tx.lossPolicy.findFirst({
            where: { effectiveFrom: { lte: acceptanceAt } },
            orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
          })
        : null

      const calculation = calculateClaimLossShare({
        claimType: row.claim_type,
        intakeEligibility,
        claimedLossMinor: input.claimedLossMinor,
        documentedRecoveryMinor: input.documentedRecoveryMinor,
        policyPercent: policy ? Number(policy.companySharePercent) : null,
      })

      const updated = await tx.claim.update({
        where: { id: row.id },
        data: {
          status: "assessment_pending_approval",
          intakeEligibility,
          claimedLossMinor: input.claimedLossMinor,
          documentedRecoveryMinor: input.documentedRecoveryMinor,
          eligibleNetLossMinor: calculation.eligibleNetLossMinor,
          policyVersionId: policy!.id,
          policyPercentage: policy!.companySharePercent,
          calculatedCompanyShareMinor: calculation.calculatedCompanyShareMinor,
          assessmentReason: input.assessmentReason,
          assessedById: input.actorId,
          assessedAt: now,
        },
        include: claimInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.claim_assessment_prepared",
          resourceType: "claim",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: {
            policyVersion: policy!.version,
            policyPercentage: Number(policy!.companySharePercent),
            eligibleNetLossMinor: calculation.eligibleNetLossMinor,
            calculatedCompanyShareMinor: calculation.calculatedCompanyShareMinor,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 200,
          responseBody: { claimId: updated.id },
          now,
        })
      }

      return { claim: mapClaim(updated), idempotentReplay: false }
    })
  }

  async decideClaimApprovalAtomic(input: {
    readonly claimId: string
    readonly decision: "approved" | "declined"
    readonly decisionReason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly claim: ClaimInternal; readonly idempotentReplay: boolean }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `claim.decide:${input.claimId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{ readonly claimId: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          const existing = await tx.claim.findUniqueOrThrow({
            where: { id: cached.claimId },
            include: claimInclude,
          })
          return { claim: mapClaim(existing), idempotentReplay: true }
        }
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          company_id: string
          status: string
          assessed_by_id: string | null
          intake_eligibility: string
        }>
      >`
        SELECT id, reference, company_id, status, assessed_by_id, intake_eligibility
        FROM claims
        WHERE id = ${input.claimId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Claim not found.")

      if (row.status === "approved" || row.status === "declined" || row.status === "settled") {
        throw new ConflictError("Claim has already been decided.", "claim_already_decided")
      }

      if (input.decision === "approved") {
        if (row.status !== "assessment_pending_approval" || !row.assessed_by_id) {
          throw new ConflictError(
            "Prepare the finance loss-sharing calculation before approving a claim.",
            "claim_assessment_required",
          )
        }
        if (row.intake_eligibility !== "eligible") {
          throw new ConflictError(
            "Claim is ineligible for payout under the origin intake policy.",
            "claim_ineligible_origin_intake",
          )
        }
        assertDistinctFinanceApprover({
          preparedById: row.assessed_by_id,
          approverId: input.actorId,
          actionLabel: "cargo-loss claim",
        })
      }

      const updated = await tx.claim.update({
        where: { id: row.id },
        data: {
          status: input.decision,
          decisionReason: input.decisionReason,
          approvedById: input.actorId,
          approvedAt: now,
        },
        include: claimInclude,
      })

      const recipient = await resolveCompanyBillingRecipient(tx, row.company_id)
      if (recipient.userIds.length > 0) {
        await tx.notification.createMany({
          data: recipient.userIds.map((userId) => ({
            userId,
            companyId: row.company_id,
            title: `Claim ${row.reference} ${input.decision}`,
            body: input.decisionReason,
            resourceType: "claim",
            resourceId: row.id,
            reference: row.reference,
          })),
        })
      }

      await tx.outboxEvent.create({
        data: {
          eventType: BILLING_EVENT_TYPES.NOTIFY_CLAIM_UPDATED,
          aggregateType: "claim",
          aggregateId: row.id,
          payload: {
            claimId: row.id,
            claimReference: row.reference,
            status: input.decision,
            decisionReason: input.decisionReason,
            customerEmail: recipient.email,
            companyName: recipient.billingName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: `billing.claim_${input.decision}`,
          resourceType: "claim",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: { decisionReason: input.decisionReason },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 200,
          responseBody: { claimId: updated.id },
          now,
        })
      }

      return { claim: mapClaim(updated), idempotentReplay: false }
    })
  }

  async settleClaimAtomic(input: {
    readonly claimId: string
    readonly settlementReference: string
    readonly settledMinor: number
    readonly decisionReason?: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly claim: ClaimInternal; readonly idempotentReplay: boolean }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `claim.settle:${input.claimId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{ readonly claimId: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          const existing = await tx.claim.findUniqueOrThrow({
            where: { id: cached.claimId },
            include: claimInclude,
          })
          return { claim: mapClaim(existing), idempotentReplay: true }
        }
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          company_id: string
          status: string
          calculated_company_share_minor: number | null
        }>
      >`
        SELECT id, reference, company_id, status, calculated_company_share_minor
        FROM claims
        WHERE id = ${input.claimId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Claim not found.")
      if (row.status !== "approved") {
        throw new ConflictError(
          "Claim must be approved before recording settlement.",
          "claim_not_approved",
        )
      }
      if (
        row.calculated_company_share_minor !== null &&
        input.settledMinor > row.calculated_company_share_minor
      ) {
        throw new ConflictError(
          `Settled payout (${input.settledMinor}) cannot exceed approved company share (${row.calculated_company_share_minor}).`,
          "claim_settlement_exceeds_approved",
        )
      }

      const updated = await tx.claim.update({
        where: { id: row.id },
        data: {
          status: "settled",
          settledMinor: input.settledMinor,
          settlementReference: input.settlementReference,
          settledAt: now,
          ...(input.decisionReason ? { decisionReason: input.decisionReason } : {}),
        },
        include: claimInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.claim_settled",
          resourceType: "claim",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: {
            settledMinor: input.settledMinor,
            settlementReference: input.settlementReference,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 200,
          responseBody: { claimId: updated.id },
          now,
        })
      }

      return { claim: mapClaim(updated), idempotentReplay: false }
    })
  }

  async createInvoiceDisputeAtomic(input: {
    readonly invoiceId: string
    readonly questionedAmountMinor: number
    readonly reason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly dispute: InvoiceDisputeInternal; readonly idempotentReplay: boolean }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `dispute.create:${input.invoiceId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{ readonly disputeId: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          const existing = await tx.invoiceDispute.findUniqueOrThrow({
            where: { id: cached.disputeId },
            include: disputeInclude,
          })
          return { dispute: mapDispute(existing), idempotentReplay: true }
        }
      }

      const invoice = await tx.invoice.findUnique({ where: { id: input.invoiceId } })
      if (!invoice) throw new NotFoundError("Invoice not found.")

      const created = await tx.invoiceDispute.create({
        data: {
          reference: generateBillingReference("DSP"),
          invoiceId: invoice.id,
          companyId: invoice.companyId,
          questionedAmountMinor: input.questionedAmountMinor,
          currency: invoice.currency,
          reason: input.reason,
          status: "open",
          createdById: input.actorId,
        },
        include: disputeInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: invoice.companyId,
          actorId: input.actorId,
          action: "billing.invoice_dispute_created",
          resourceType: "invoice_dispute",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            reference: created.reference,
            invoiceId: invoice.id,
            questionedAmountMinor: input.questionedAmountMinor,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: { disputeId: created.id },
          now,
        })
      }

      return { dispute: mapDispute(created), idempotentReplay: false }
    })
  }

  async listDisputesForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{
    readonly items: readonly InvoiceDisputeInternal[]
    readonly nextCursor: string | null
  }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }
    const companyIds = [...input.companyIds]

    const rows = await prisma.invoiceDispute.findMany({
      where: {
        ...(input.isStaff
          ? { companyId: { in: companyIds } }
          : {
              OR: [
                { companyId: { in: companyIds } },
                {
                  invoice: {
                    shipment: {
                      parties: {
                        some: { companyId: { in: companyIds }, active: true, role: "payer" },
                      },
                    },
                  },
                },
              ],
            }),
        ...(input.cursor
          ? {
              OR: [
                { createdAt: { lt: input.cursor.createdAt } },
                { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
              ],
            }
          : {}),
      },
      include: disputeInclude,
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

    return { items: pageRows.map(mapDispute), nextCursor }
  }

  async findDisputeById(disputeId: string): Promise<InvoiceDisputeInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.invoiceDispute.findUnique({
      where: { id: disputeId },
      include: disputeInclude,
    })
    return row ? mapDispute(row) : null
  }

  async decideInvoiceDisputeAtomic(input: {
    readonly disputeId: string
    readonly status: InvoiceDisputeStatus
    readonly decisionNote: string
    readonly adjustmentMinor: number
    readonly approveAdjustment: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceDisputeInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          invoice_id: string
          company_id: string
          status: InvoiceDisputeStatus
          prepared_by_id: string | null
          adjustment_minor: number
        }>
      >`
        SELECT id, reference, invoice_id, company_id, status, prepared_by_id, adjustment_minor
        FROM invoice_disputes
        WHERE id = ${input.disputeId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice dispute not found.")

      if (row.status === "resolved_adjusted" || row.status === "resolved_upheld") {
        throw new ConflictError(
          "This invoice dispute has already been resolved and cannot be modified.",
          "dispute_already_decided",
        )
      }

      let preparedById = row.prepared_by_id
      let approvedById: string | null = null
      let decidedAt: Date | null = null
      let persistedAdjustmentMinor = row.adjustment_minor
      let persistedStatus: InvoiceDisputeStatus = input.status

      if (input.approveAdjustment) {
        if (input.status !== "resolved_adjusted") {
          throw new ValidationError(
            "Approving a dispute credit adjustment requires status 'resolved_adjusted'.",
          )
        }
        if (!row.prepared_by_id || row.adjustment_minor <= 0) {
          throw new ConflictError(
            "Prepare a positive dispute credit adjustment before finance approval.",
            "dispute_adjustment_not_prepared",
          )
        }
        if (input.adjustmentMinor !== undefined && input.adjustmentMinor !== row.adjustment_minor) {
          throw new ConflictError(
            "Prepared dispute adjustment amount cannot be modified during approval.",
            "dispute_adjustment_mismatch",
          )
        }
        assertDistinctFinanceApprover({
          preparedById: row.prepared_by_id,
          approverId: input.actorId,
          actionLabel: "invoice dispute credit adjustment",
        })

        const appliedAdjustmentMinor = row.adjustment_minor
        persistedAdjustmentMinor = appliedAdjustmentMinor
        persistedStatus = "resolved_adjusted"
        approvedById = input.actorId
        decidedAt = now

        await tx.$queryRaw`
          SELECT id
          FROM invoices
          WHERE id = ${row.invoice_id}::uuid
          FOR UPDATE
        `
        const inv = await tx.invoice.findUniqueOrThrow({
          where: { id: row.invoice_id },
          include: { lines: true },
        })
        const lastSort = inv.lines.reduce((max, l) => Math.max(max, l.sortOrder), 0)
        const createdCredit = await tx.invoiceLine.create({
          data: {
            invoiceId: inv.id,
            sortOrder: lastSort + 1,
            kind: "credit",
            description: `Dispute ${row.reference} credit adjustment`,
            quantity: 1,
            unitAmountMinor: appliedAdjustmentMinor,
            amountMinor: appliedAdjustmentMinor,
            isCustomerVisible: true,
            evidenceNote: input.decisionNote,
            preparedById: row.prepared_by_id,
            approvedById: input.actorId,
            approvedAt: now,
          },
        })

        const allLines = [...inv.lines, createdCredit]
        const recomputed = computeInvoiceAmounts({
          lines: allLines.map((l) => ({
            kind: l.kind,
            quantity: l.quantity,
            unitAmountMinor: l.unitAmountMinor,
            isApproved: l.kind === "customer_charge" || l.approvedAt !== null,
            approvedAt: l.approvedAt,
          })),
          settledMinor: inv.settledMinor,
          customerApprovalContext: {
            customerApprovalRequired: inv.customerApprovalRequired,
            customerApprovedAt: inv.customerApprovedAt,
          },
        })
        await tx.invoice.update({
          where: { id: inv.id },
          data: {
            totalMinor: recomputed.totalMinor,
            creditedMinor: recomputed.creditedMinor,
            status:
              recomputed.remainingBalanceMinor === 0 && inv.status !== "draft"
                ? "paid"
                : inv.status,
          },
        })
      } else if (input.status === "resolved_adjusted") {
        const nextAdjustmentMinor = input.adjustmentMinor ?? row.adjustment_minor
        if (nextAdjustmentMinor <= 0) {
          throw new ValidationError(
            "Enter a positive adjustment amount to prepare a dispute credit.",
            {
              adjustmentMinor: ["Adjustment amount must be positive."],
            },
          )
        }
        preparedById = input.actorId
        persistedAdjustmentMinor = nextAdjustmentMinor
        persistedStatus = "under_review"
      } else if (input.status === "resolved_upheld") {
        persistedAdjustmentMinor = 0
        persistedStatus = "resolved_upheld"
        approvedById = input.actorId
        decidedAt = now
      } else {
        persistedStatus = input.status
        if (input.adjustmentMinor !== undefined) {
          persistedAdjustmentMinor = input.adjustmentMinor
          if (input.adjustmentMinor > 0) {
            preparedById = input.actorId
          }
        }
      }

      const updated = await tx.invoiceDispute.update({
        where: { id: row.id },
        data: {
          status: persistedStatus,
          decisionNote: input.decisionNote,
          adjustmentMinor: persistedAdjustmentMinor,
          preparedById,
          ...(approvedById ? { approvedById } : {}),
          ...(decidedAt ? { decidedAt } : {}),
        },
        include: disputeInclude,
      })

      const recipient = await resolveCompanyBillingRecipient(tx, row.company_id)
      if (recipient.userIds.length > 0) {
        await tx.notification.createMany({
          data: recipient.userIds.map((userId) => ({
            userId,
            companyId: row.company_id,
            title: `Dispute ${row.reference}: ${persistedStatus.replaceAll("_", " ")}`,
            body: input.decisionNote,
            resourceType: "invoice_dispute",
            resourceId: row.id,
            reference: row.reference,
          })),
        })
      }

      await tx.outboxEvent.create({
        data: {
          eventType: BILLING_EVENT_TYPES.NOTIFY_DISPUTE_DECIDED,
          aggregateType: "invoice_dispute",
          aggregateId: row.id,
          payload: {
            disputeId: row.id,
            disputeReference: row.reference,
            status: persistedStatus,
            decisionNote: input.decisionNote,
            customerEmail: recipient.email,
            companyName: recipient.billingName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.invoice_dispute_decided",
          resourceType: "invoice_dispute",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: {
            status: persistedStatus,
            adjustmentMinor: persistedAdjustmentMinor,
            approveAdjustment: input.approveAdjustment,
          },
        },
      })

      return mapDispute(updated)
    })
  }

  async getDashboardBillingAggregatesForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
  }): Promise<{
    readonly openInvoices: number
    readonly outstandingByCurrency: readonly {
      readonly currency: string
      readonly outstandingMinor: number
      readonly invoiceCount: number
    }[]
    readonly openClaims: number
    readonly openDisputes: number
  }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) {
      return {
        openInvoices: 0,
        outstandingByCurrency: [],
        openClaims: 0,
        openDisputes: 0,
      }
    }

    const companyIds = [...input.companyIds]

    const [currencyRows, openClaims, openDisputes] = await Promise.all([
      prisma.$queryRaw<
        Array<{ currency: string; invoice_count: number; outstanding_minor: bigint }>
      >`
        SELECT
          i.currency,
          COUNT(*)::int AS invoice_count,
          COALESCE(SUM(GREATEST(0, GREATEST(0, i.total_minor - i.credited_minor) - i.settled_minor)), 0)::bigint AS outstanding_minor
        FROM invoices i
        LEFT JOIN shipments s ON s.id = i.shipment_id
        WHERE i.status IN ('issued', 'partially_paid')
          AND (
            i.company_id = ANY(${companyIds}::uuid[])
            OR (
              NOT ${input.isStaff}::boolean
              AND EXISTS (
                SELECT 1
                FROM shipment_parties sp
                WHERE sp.shipment_id = s.id
                  AND sp.active = true
                  AND sp.role = 'payer'
                  AND sp.company_id = ANY(${companyIds}::uuid[])
              )
            )
          )
        GROUP BY i.currency
        ORDER BY i.currency ASC
      `,
      prisma.claim.count({
        where: {
          status: { notIn: ["declined", "settled"] },
          ...(input.isStaff
            ? { companyId: { in: companyIds } }
            : {
                OR: [
                  { companyId: { in: companyIds } },
                  {
                    shipment: {
                      parties: { some: { companyId: { in: companyIds }, active: true } },
                    },
                  },
                ],
              }),
        },
      }),
      prisma.invoiceDispute.count({
        where: {
          status: { notIn: ["resolved_adjusted", "resolved_upheld"] },
          ...(input.isStaff
            ? { companyId: { in: companyIds } }
            : {
                OR: [
                  { companyId: { in: companyIds } },
                  {
                    invoice: {
                      shipment: {
                        parties: {
                          some: { companyId: { in: companyIds }, active: true, role: "payer" },
                        },
                      },
                    },
                  },
                ],
              }),
        },
      }),
    ])

    const outstandingByCurrency = currencyRows.map((r) => ({
      currency: r.currency,
      outstandingMinor: Number(r.outstanding_minor),
      invoiceCount: r.invoice_count,
    }))
    const openInvoices = outstandingByCurrency.reduce((sum, item) => sum + item.invoiceCount, 0)

    return {
      openInvoices,
      outstandingByCurrency,
      openClaims,
      openDisputes,
    }
  }
}
