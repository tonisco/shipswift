import { formatMinorAmount } from "../../../../contracts/money"
import type { Prisma } from "../../../../generated/prisma/client"
import { getPrismaClient } from "../../../infrastructure/prisma"
import { ConflictError, NotFoundError, ValidationError } from "../../identity/domain/errors"
import type {
  BillingListCursor,
  BillingRepository,
  GatewayCheckoutSessionResult,
  InvoiceLineInput,
} from "../application/ports"
import {
  assertCheckoutAllowed,
  assertDistinctFinanceApprover,
  assertInvoiceDraftEditable,
  assertInvoiceIssuable,
  assertRefundAmountAvailable,
  assertSettlementAllowed,
  BILLING_EVENT_TYPES,
  calculateClaimLossShare,
  claimAcceptanceDate,
  type ClaimInternal,
  type ClaimStatus,
  type ClaimType,
  computeInvoiceAmounts,
  computeRefundAvailability,
  evaluateClaimIntakeEligibility,
  generateBillingReference,
  type InvoiceDisputeInternal,
  type InvoiceDisputeStatus,
  type InvoiceInternal,
  type InvoiceStatus,
  isSurchargeCustomerApproved,
  type LossPolicyView,
  type PaymentAttemptInternal,
  type PaymentAttemptStatus,
  type PaymentEventView,
  type PaymentProviderName,
  type ReceiptView,
  type RefundRequestInternal,
  type RefundTransactionView,
  resolveInvoiceStatusAfterBalanceChange,
  type SettlementMethod,
  type SettlementView,
  shouldTransitionPaymentStatus,
} from "../domain/billing"

// All callers hold the invoice row lock. Unmatched captures never funded the invoice.
async function resolveRefundSource(
  tx: Prisma.TransactionClient,
  invoice: { id: string; settled_minor: number; refunded_minor: number },
  paymentId: string | null,
  amountMinor: number,
  excludeId?: string,
  offlineOnly = false,
) {
  const captures = await tx.paymentAttempt.findMany({
    where: { invoiceId: invoice.id, status: "succeeded" },
    select: {
      id: true,
      provider: true,
      providerAccountId: true,
      providerPaymentId: true,
      settlementId: true,
      amountMinor: true,
      refundedMinor: true,
      failureCode: true,
    },
  })
  const reserved = await tx.refundRequest.findMany({
    where: {
      invoiceId: invoice.id,
      status: { in: ["approved", "processing"] },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { paymentAttemptId: true, approvedAmountMinor: true },
  })
  const matched = captures.filter((c) => c.settlementId)
  const settledIds = new Set(matched.map((c) => c.id))
  const reservedFor = (id: string | null) =>
    reserved.reduce((sum, r) => sum + (r.paymentAttemptId === id ? r.approvedAmountMinor : 0), 0)
  const netOnline = matched.reduce((total, c) => total + c.amountMinor - c.refundedMinor, 0)
  const offline = Math.max(
    0,
    invoice.settled_minor - invoice.refunded_minor - netOnline - reservedFor(null),
  )
  let attempt = captures.find((c) => c.id === paymentId)
  if (paymentId && !attempt)
    throw new ConflictError("Select a captured payment on this invoice.", "payment_not_captured")
  if (!paymentId && netOnline > 0 && !offlineOnly && !excludeId) {
    const available = matched.filter(
      (c) => c.amountMinor - c.refundedMinor - reservedFor(c.id) >= amountMinor,
    )
    if (available.length > 1 || (available.length && offline >= amountMinor))
      throw new ConflictError(
        "Select the original payment for this refund.",
        "refund_payment_required",
      )
    attempt = available[0]
    if (!attempt && offline < amountMinor)
      assertRefundAmountAvailable({
        amountMinor,
        availableMinor: Math.max(
          offline,
          ...matched.map((c) => c.amountMinor - c.refundedMinor - reservedFor(c.id)),
        ),
      })
  }
  if (attempt && !attempt.settlementId && attempt.failureCode !== "unmatched_settlement")
    throw new ConflictError(
      "Reconcile the capture discrepancy before refunding it.",
      "capture_discrepancy",
    )
  const attemptReserved = attempt ? reservedFor(attempt.id) : 0
  const invoiceReserved = reserved.reduce(
    (sum, r) =>
      sum + (!r.paymentAttemptId || settledIds.has(r.paymentAttemptId) ? r.approvedAmountMinor : 0),
    0,
  )
  const { availableMinor } = computeRefundAvailability({
    invoiceSettledMinor: invoice.settled_minor,
    invoiceRefundedMinor: invoice.refunded_minor,
    invoiceReservedRefundMinor: invoiceReserved,
    attemptCapturedMinor: attempt?.amountMinor ?? null,
    attemptRefundedMinor: attempt?.refundedMinor ?? null,
    attemptReservedRefundMinor: attemptReserved,
  })
  assertRefundAmountAvailable({
    amountMinor,
    availableMinor: !attempt
      ? offline
      : attempt.settlementId
        ? availableMinor
        : attempt.amountMinor - attempt.refundedMinor - attemptReserved,
  })
  return attempt
}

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

const paymentAttemptInclude = {
  company: { select: { name: true } },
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
  settlement: {
    select: {
      receipt: { select: { id: true, reference: true } },
    },
  },
  events: { orderBy: [{ occurredAt: "desc" as const }, { createdAt: "desc" as const }] },
} satisfies Prisma.PaymentAttemptInclude

type PaymentAttemptWithIncludes = Prisma.PaymentAttemptGetPayload<{
  include: typeof paymentAttemptInclude
}>

const refundRequestInclude = {
  company: { select: { name: true } },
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
  paymentAttempt: { select: { reference: true } },
  transactions: { orderBy: [{ createdAt: "desc" as const }] },
} satisfies Prisma.RefundRequestInclude

type RefundRequestWithIncludes = Prisma.RefundRequestGetPayload<{
  include: typeof refundRequestInclude
}>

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
    refundedMinor: row.refundedMinor,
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

function mapPaymentAttempt(row: PaymentAttemptWithIncludes): PaymentAttemptInternal {
  return {
    id: row.id,
    reference: row.reference,
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoice.invoiceNumber,
    companyId: row.companyId,
    companyName: row.company.name,
    initiatedById: row.initiatedById,
    provider: row.provider,
    providerAccountId: row.providerAccountId,
    providerSessionId: row.providerSessionId,
    providerPaymentId: row.providerPaymentId,
    status: row.status,
    currency: row.currency,
    amountMinor: row.amountMinor,
    refundedMinor: row.refundedMinor,
    checkoutUrl: row.checkoutUrl,
    returnUrl: row.returnUrl,
    cancelUrl: row.cancelUrl,
    failureCode: row.failureCode,
    failureMessage: row.failureMessage,
    expiresAt: row.expiresAt,
    settledAt: row.settledAt,
    settlementId: row.settlementId,
    receiptId: row.settlement?.receipt?.id ?? null,
    receiptReference: row.settlement?.receipt?.reference ?? null,
    activePayerCompanyIds: row.invoice.shipment?.parties.map((p) => p.companyId) ?? [],
    events: row.events.map((e): PaymentEventView => ({
      id: e.id,
      provider: e.provider,
      externalEventId: e.externalEventId,
      eventType: e.eventType,
      status: e.status,
      amountMinor: e.amountMinor,
      currency: e.currency,
      occurredAt: e.occurredAt,
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapRefundRequest(row: RefundRequestWithIncludes): RefundRequestInternal {
  return {
    id: row.id,
    reference: row.reference,
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoice.invoiceNumber,
    companyId: row.companyId,
    companyName: row.company.name,
    paymentAttemptId: row.paymentAttemptId,
    paymentAttemptReference: row.paymentAttempt?.reference ?? null,
    requestedById: row.requestedById,
    currency: row.currency,
    requestedAmountMinor: row.requestedAmountMinor,
    approvedAmountMinor: row.approvedAmountMinor,
    refundedMinor: row.refundedMinor,
    reason: row.reason,
    status: row.status,
    decisionNote: row.decisionNote,
    preparedById: row.preparedById,
    preparedAt: row.preparedAt,
    approvedById: row.approvedById,
    approvedAt: row.approvedAt,
    decidedAt: row.decidedAt,
    activePayerCompanyIds: row.invoice.shipment?.parties.map((p) => p.companyId) ?? [],
    transactions: row.transactions.map((t): RefundTransactionView => ({
      id: t.id,
      reference: t.reference,
      provider: t.provider,
      providerAccountId: t.providerAccountId,
      providerRefundId: t.providerRefundId,
      currency: t.currency,
      amountMinor: t.amountMinor,
      status: t.status,
      failureCode: t.failureCode,
      failureMessage: t.failureMessage,
      settledAt: t.settledAt,
      createdAt: t.createdAt,
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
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

async function resolveInvoiceBillingRecipient(
  tx: Prisma.TransactionClient,
  invoiceCompanyId: string,
  shipmentId: string | null,
): Promise<{
  readonly email: string | null
  readonly billingName: string
  readonly userIds: string[]
}> {
  if (shipmentId) {
    const payers = await tx.shipmentParty.findMany({
      where: { shipmentId, active: true, role: "payer" },
      select: { companyId: true },
      orderBy: { createdAt: "asc" },
    })
    if (payers.length > 0) {
      const payerIds = payers.map((p) => p.companyId)
      const [primaryRecipient, members] = await Promise.all([
        resolveCompanyBillingRecipient(tx, payerIds[0]!),
        tx.companyMembership.findMany({
          where: { companyId: { in: payerIds }, status: "active" },
          select: { userId: true },
        }),
      ])
      const uniqueUserIds = Array.from(new Set(members.map((m) => m.userId)))
      return {
        email: primaryRecipient.email,
        billingName: primaryRecipient.billingName,
        userIds: uniqueUserIds,
      }
    }
  }
  return resolveCompanyBillingRecipient(tx, invoiceCompanyId)
}

async function assertInvoiceLineEvidenceDocumentsValid(
  tx: Prisma.TransactionClient,
  lines: readonly InvoiceLineInput[],
  context: {
    readonly companyId: string
    readonly shipmentId: string | null
    readonly invoiceId: string | null
  },
): Promise<void> {
  const docIds = Array.from(
    new Set(
      lines
        .map((line) => line.evidenceDocumentId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  )
  if (docIds.length === 0) return

  const docs = await tx.document.findMany({
    where: { id: { in: docIds } },
    select: { id: true, companyId: true, shipmentId: true, invoiceId: true },
  })
  const byId = new Map(docs.map((doc) => [doc.id, doc]))

  for (const docId of docIds) {
    const doc = byId.get(docId)
    if (!doc) {
      throw new NotFoundError("Line evidence document was not found.")
    }
    const matchesCompany = doc.companyId === context.companyId
    const matchesShipment = context.shipmentId !== null && doc.shipmentId === context.shipmentId
    if (!matchesCompany && !matchesShipment) {
      throw new NotFoundError(
        "Line evidence document does not belong to this customer or shipment.",
      )
    }
    if (doc.invoiceId && context.invoiceId && doc.invoiceId !== context.invoiceId) {
      throw new ConflictError(
        "Line evidence document belongs to a different invoice.",
        "evidence_document_wrong_invoice",
      )
    }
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
      let resolvedShipmentCompanyId: string | null = null
      let estimatedCarrierCostMinor = input.estimatedCarrierCostMinor ?? 0

      if (input.shipmentId) {
        const shipment = await tx.shipment.findUnique({
          where: { id: input.shipmentId },
          select: {
            companyId: true,
            bookingId: true,
            booking: { select: { estimatedCostMinor: true } },
            parties: {
              where: { active: true, role: "payer" },
              select: { companyId: true },
            },
          },
        })
        if (!shipment) {
          throw new NotFoundError("Shipment not found for this customer company.")
        }
        const isShipmentOwner = shipment.companyId === input.companyId
        const isActivePayer = shipment.parties.some((p) => p.companyId === input.companyId)
        if (!isShipmentOwner && !isActivePayer) {
          throw new NotFoundError("Shipment not found for this customer company.")
        }
        resolvedShipmentCompanyId = shipment.companyId
        if (!resolvedBookingId) {
          resolvedBookingId = shipment.bookingId
        } else if (shipment.bookingId !== resolvedBookingId) {
          throw new ConflictError(
            "Booking does not match the selected shipment.",
            "booking_shipment_mismatch",
          )
        }
        if (input.estimatedCarrierCostMinor === undefined) {
          estimatedCarrierCostMinor = shipment.booking.estimatedCostMinor
        }
      }

      if (resolvedBookingId && !input.shipmentId) {
        const booking = await tx.booking.findUnique({
          where: { id: resolvedBookingId },
          select: { id: true, companyId: true },
        })
        if (
          !booking ||
          (booking.companyId !== input.companyId && booking.companyId !== resolvedShipmentCompanyId)
        ) {
          throw new NotFoundError("Booking not found for this customer company.")
        }
      }

      await assertInvoiceLineEvidenceDocumentsValid(tx, input.lines, {
        companyId: input.companyId,
        shipmentId: input.shipmentId,
        invoiceId: null,
      })

      const computed = computeInvoiceAmounts({
        lines: input.lines.map((l) => ({
          kind: l.kind,
          quantity: l.quantity,
          unitAmountMinor: l.unitAmountMinor,
          isApproved: l.kind !== "credit",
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
              approvedById: l.kind === "credit" ? null : input.actorId,
              approvedAt: l.kind === "credit" ? null : now,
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

    const filters: Prisma.InvoiceWhereInput[] = [
      input.isStaff
        ? { companyId: { in: companyIds } }
        : {
            status: { not: "draft" },
          },
    ]

    if (!input.isStaff) {
      filters.push({
        OR: [
          {
            shipment: {
              parties: {
                some: { companyId: { in: companyIds }, active: true, role: "payer" },
              },
            },
          },
          {
            AND: [
              { companyId: { in: companyIds } },
              {
                NOT: {
                  shipment: {
                    parties: {
                      some: {
                        active: true,
                        role: "payer",
                        companyId: { notIn: companyIds },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      })
    }
    if (input.status) {
      filters.push({ status: input.status })
    }
    if (input.search) {
      filters.push({ invoiceNumber: { contains: input.search, mode: "insensitive" } })
    }
    if (input.cursor) {
      filters.push({
        OR: [
          { createdAt: { lt: input.cursor.createdAt } },
          { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
        ],
      })
    }

    const rows = await prisma.invoice.findMany({
      where: { AND: filters },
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

      const fullRow = await tx.invoice.findUniqueOrThrow({
        where: { id: row.id },
        select: { shipmentId: true },
      })

      if (input.lines) {
        await assertInvoiceLineEvidenceDocumentsValid(tx, input.lines, {
          companyId: row.company_id,
          shipmentId: fullRow.shipmentId,
          invoiceId: row.id,
        })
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
            approvedById: l.kind === "credit" ? null : input.actorId,
            approvedAt: l.kind === "credit" ? null : now,
          })),
        })
        computedTotals = computeInvoiceAmounts({
          lines: input.lines.map((l) => ({
            kind: l.kind,
            quantity: l.quantity,
            unitAmountMinor: l.unitAmountMinor,
            isApproved: l.kind !== "credit",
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

      const invMeta = await tx.invoice.findUniqueOrThrow({
        where: { id: row.id },
        select: { shipmentId: true, settledMinor: true },
      })
      await assertInvoiceLineEvidenceDocumentsValid(tx, input.lines, {
        companyId: row.company_id,
        shipmentId: invMeta.shipmentId,
        invoiceId: row.id,
      })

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
        Array<{ id: string; company_id: string; shipment_id: string | null; status: InvoiceStatus }>
      >`
        SELECT id, company_id, shipment_id, status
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

      if (input.line.kind !== "credit" && input.line.kind !== "surcharge") {
        throw new ValidationError(
          "Post-issue adjustment lines must have kind 'credit' or 'surcharge'.",
          {
            "proposeAdjustmentLine.kind": ["Kind must be 'credit' or 'surcharge'."],
          },
        )
      }
      await assertInvoiceLineEvidenceDocumentsValid(tx, [input.line], {
        companyId: row.company_id,
        shipmentId: row.shipment_id,
        invoiceId: row.id,
      })
      const kind = input.line.kind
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
          refunded_minor: number
          status: InvoiceStatus
          customer_approval_required: boolean
          customer_approved_at: Date | null
        }>
      >`
        SELECT id, company_id, settled_minor, refunded_minor, status, customer_approval_required, customer_approved_at
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")
      if (row.status === "void") {
        throw new ConflictError("Void invoices cannot be modified.", "invoice_void")
      }

      const line = await tx.invoiceLine.findUnique({ where: { id: input.lineId } })
      if (!line || line.invoiceId !== row.id) {
        throw new NotFoundError("Adjustment line not found on this invoice.")
      }
      if (row.status === "draft" && line.kind !== "credit") {
        throw new ConflictError(
          "Post-issue adjustments apply only to issued invoices.",
          "invoice_not_issued",
        )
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
        refundedMinor: row.refunded_minor,
        customerApprovalContext: {
          customerApprovalRequired: nextCustomerApprovalRequired,
          customerApprovedAt: row.customer_approved_at,
        },
      })

      const { nextStatus } = resolveInvoiceStatusAfterBalanceChange({
        totalMinor: recomputed.totalMinor,
        creditedMinor: recomputed.creditedMinor,
        settledMinor: row.settled_minor,
        refundedMinor: row.refunded_minor,
        currentStatus: row.status,
      })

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
          refunded_minor: number
          customer_approval_required: boolean
          customer_approved_at: Date | null
        }>
      >`
        SELECT id, company_id, status, settled_minor, refunded_minor, customer_approval_required, customer_approved_at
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
        refundedMinor: row.refunded_minor,
        customerApprovalContext: {
          customerApprovalRequired: false,
          customerApprovedAt,
        },
      })

      const { nextStatus } = resolveInvoiceStatusAfterBalanceChange({
        totalMinor: recomputed.totalMinor,
        creditedMinor: recomputed.creditedMinor,
        settledMinor: row.settled_minor,
        refundedMinor: row.refunded_minor,
        currentStatus: row.status,
      })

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
        Array<{
          id: string
          company_id: string
          shipment_id: string | null
          status: InvoiceStatus
          total_minor: number
        }>
      >`
        SELECT id, company_id, shipment_id, status, total_minor
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")

      const lines = await tx.invoiceLine.findMany({ where: { invoiceId: row.id } })
      const unapprovedCredit = lines.find((l) => l.kind === "credit" && l.approvedAt === null)
      if (unapprovedCredit) {
        throw new ConflictError(
          "Approve all draft credit lines with a distinct finance lead before issuing.",
          "unapproved_credit_line",
        )
      }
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

      const recipient = await resolveInvoiceBillingRecipient(tx, row.company_id, row.shipment_id)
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

      if (input.method === "online_checkout") {
        throw new ValidationError(
          "Online checkout settlements must come from gateway reconciliation.",
          {
            method: ["Select a manual settlement method."],
          },
        )
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          company_id: string
          shipment_id: string | null
          invoice_number: string
          currency: string
          status: InvoiceStatus
          total_minor: number
          settled_minor: number
          credited_minor: number
          refunded_minor: number
        }>
      >`
        SELECT id, company_id, shipment_id, invoice_number, currency, status, total_minor, settled_minor, credited_minor, refunded_minor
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
        if (
          !evidenceDoc ||
          (evidenceDoc.companyId !== row.company_id &&
            (!row.shipment_id || evidenceDoc.shipmentId !== row.shipment_id))
        ) {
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

      const netSettledMinor = Math.max(0, row.settled_minor - row.refunded_minor)
      const remainingBalance = Math.max(
        0,
        Math.max(0, row.total_minor - row.credited_minor) - netSettledMinor,
      )
      const { nextStatus, nextRemainingMinor } = assertSettlementAllowed({
        status: row.status,
        remainingBalanceMinor: remainingBalance,
        amountMinor: input.amountMinor,
      })

      const recipient = await resolveInvoiceBillingRecipient(tx, row.company_id, row.shipment_id)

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
    readonly status?: ClaimStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{ readonly items: readonly ClaimInternal[]; readonly nextCursor: string | null }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }
    const companyIds = [...input.companyIds]

    const filters: Prisma.ClaimWhereInput[] = [
      input.isStaff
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
          },
    ]

    if (input.status) {
      filters.push({ status: input.status })
    }
    if (input.search) {
      filters.push({
        OR: [
          { reference: { contains: input.search, mode: "insensitive" } },
          { subject: { contains: input.search, mode: "insensitive" } },
          { company: { name: { contains: input.search, mode: "insensitive" } } },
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

    const rows = await prisma.claim.findMany({
      where: { AND: filters },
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
      if (!Number.isInteger(input.settledMinor) || input.settledMinor <= 0) {
        throw new ValidationError("Settled payout must be positive.", {
          settledMinor: ["Enter a positive settlement amount."],
        })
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

      const recipient = await resolveCompanyBillingRecipient(tx, row.company_id)
      if (recipient.userIds.length > 0) {
        await tx.notification.createMany({
          data: recipient.userIds.map((userId) => ({
            userId,
            companyId: row.company_id,
            title: `Claim ${row.reference} settled`,
            body: `Payout ${formatMinorAmount(updated.currency, input.settledMinor)} settled under reference ${input.settlementReference}.`,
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
            status: "settled",
            decisionReason:
              input.decisionReason ??
              `Payout ${formatMinorAmount(updated.currency, input.settledMinor)} settled (${input.settlementReference}).`,
            customerEmail: recipient.email,
            companyName: recipient.billingName,
          },
        },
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

    const filters: Prisma.InvoiceDisputeWhereInput[] = [
      input.isStaff
        ? { companyId: { in: companyIds } }
        : {
            OR: [
              {
                invoice: {
                  shipment: {
                    parties: {
                      some: { companyId: { in: companyIds }, active: true, role: "payer" },
                    },
                  },
                },
              },
              {
                AND: [
                  { companyId: { in: companyIds } },
                  {
                    NOT: {
                      invoice: {
                        shipment: {
                          parties: {
                            some: {
                              active: true,
                              role: "payer",
                              companyId: { notIn: companyIds },
                            },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
    ]
    if (input.cursor) {
      filters.push({
        OR: [
          { createdAt: { lt: input.cursor.createdAt } },
          { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
        ],
      })
    }

    const rows = await prisma.invoiceDispute.findMany({
      where: { AND: filters },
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
        const remainingCreditableMinor = Math.max(0, inv.totalMinor - inv.creditedMinor)
        if (appliedAdjustmentMinor > remainingCreditableMinor) {
          throw new ConflictError(
            `Dispute adjustment (${appliedAdjustmentMinor}) exceeds remaining creditable invoice amount (${remainingCreditableMinor}).`,
            "dispute_adjustment_exceeds_invoice",
          )
        }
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
          refundedMinor: inv.refundedMinor,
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
            status: resolveInvoiceStatusAfterBalanceChange({
              totalMinor: recomputed.totalMinor,
              creditedMinor: recomputed.creditedMinor,
              settledMinor: inv.settledMinor,
              refundedMinor: inv.refundedMinor,
              currentStatus: inv.status,
            }).nextStatus,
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
        const inv = await tx.invoice.findUniqueOrThrow({
          where: { id: row.invoice_id },
          select: { totalMinor: true, creditedMinor: true },
        })
        const remainingCreditableMinor = Math.max(0, inv.totalMinor - inv.creditedMinor)
        if (nextAdjustmentMinor > remainingCreditableMinor) {
          throw new ConflictError(
            `Dispute adjustment (${nextAdjustmentMinor}) exceeds remaining creditable invoice amount (${remainingCreditableMinor}).`,
            "dispute_adjustment_exceeds_invoice",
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

      const invForRecipient = await tx.invoice.findUnique({
        where: { id: row.invoice_id },
        select: { shipmentId: true },
      })
      const recipient = await resolveInvoiceBillingRecipient(
        tx,
        row.company_id,
        invForRecipient?.shipmentId ?? null,
      )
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
    readonly pendingPayments: number
    readonly openRefunds: number
  }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) {
      return {
        openInvoices: 0,
        outstandingByCurrency: [],
        openClaims: 0,
        openDisputes: 0,
        pendingPayments: 0,
        openRefunds: 0,
      }
    }

    const companyIds = [...input.companyIds]

    const [currencyRows, openClaims, openDisputes, pendingPayments, openRefunds] =
      await Promise.all([
        prisma.$queryRaw<
          Array<{ currency: string; invoice_count: number; outstanding_minor: bigint }>
        >`
        SELECT
          i.currency,
          COUNT(*)::int AS invoice_count,
          COALESCE(SUM(GREATEST(0, GREATEST(0, i.total_minor - i.credited_minor) - GREATEST(0, i.settled_minor - i.refunded_minor))), 0)::bigint AS outstanding_minor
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
        prisma.paymentAttempt.count({
          where: {
            status: { in: ["pending", "processing"] },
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
        prisma.refundRequest.count({
          where: {
            status: { in: ["requested", "under_review", "approved", "processing"] },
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
      pendingPayments,
      openRefunds,
    }
  }

  async findPaymentAttemptById(paymentAttemptId: string): Promise<PaymentAttemptInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.paymentAttempt.findUnique({
      where: { id: paymentAttemptId },
      include: paymentAttemptInclude,
    })
    return row ? mapPaymentAttempt(row) : null
  }

  async listPaymentAttemptsForInvoice(
    invoiceId: string,
  ): Promise<readonly PaymentAttemptInternal[]> {
    const prisma = getPrismaClient()
    const rows = await prisma.paymentAttempt.findMany({
      where: { invoiceId },
      include: paymentAttemptInclude,
      orderBy: [{ createdAt: "desc" }],
      take: 50,
    })
    return rows.map(mapPaymentAttempt)
  }

  async listCapturedPayments(invoiceIds: readonly string[]) {
    return getPrismaClient().paymentAttempt.findMany({
      where: { invoiceId: { in: [...invoiceIds] }, status: "succeeded" },
      select: {
        invoiceId: true,
        id: true,
        reference: true,
        settlementId: true,
        amountMinor: true,
        refundedMinor: true,
        failureCode: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    })
  }

  async listReservedRefundAmounts(invoiceIds: readonly string[]) {
    return getPrismaClient().refundRequest.findMany({
      where: {
        invoiceId: { in: [...invoiceIds] },
        status: { in: ["approved", "processing"] },
      },
      select: {
        invoiceId: true,
        paymentAttemptId: true,
        approvedAmountMinor: true,
      },
    })
  }
  async listPendingPaymentAttemptIds(limit = 50): Promise<readonly string[]> {
    const prisma = getPrismaClient()
    // Rotate checked records even when the gateway is unavailable or the status is unchanged.
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE payment_attempts SET updated_at=NOW()
    WHERE id IN (SELECT id FROM payment_attempts WHERE status IN ('pending','processing') AND checkout_url <> ''
    ORDER BY updated_at,id LIMIT ${limit} FOR UPDATE SKIP LOCKED) RETURNING id`
    return rows.map((r) => r.id)
  }

  async listPendingRefunds(limit: number) {
    return getPrismaClient().$queryRaw<
      Array<{
        id: string
        refundRequestId: string
        provider: string
        providerAccountId: string
        providerRefundId: string
      }>
    >`
    UPDATE refund_transactions SET updated_at=NOW()
    WHERE id IN (SELECT id FROM refund_transactions WHERE status='pending' AND provider_refund_id IS NOT NULL AND provider <> 'manual'
    ORDER BY updated_at,id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id,refund_request_id AS "refundRequestId",provider,provider_account_id AS "providerAccountId",provider_refund_id AS "providerRefundId"`
  }

  async checkCheckoutIdempotency(input: {
    readonly invoiceId: string
    readonly actorId: string
    readonly idempotencyKey: string
    readonly requestHash: string
  }): Promise<
    | { readonly hit: true; readonly paymentAttempt: PaymentAttemptInternal }
    | { readonly hit: false }
  > {
    const prisma = getPrismaClient()
    const scopeKey = `payment_checkout:${input.invoiceId}:${input.actorId}:${input.idempotencyKey}`
    const now = new Date()
    const existing = await prisma.idempotencyKey.findUnique({ where: { scopeKey } })
    if (!existing) return { hit: false }
    if (existing.expiresAt.getTime() <= now.getTime()) {
      return { hit: false }
    }
    if (existing.requestHash !== input.requestHash) {
      throw new ConflictError(
        "Idempotency-Key was reused with a different request payload.",
        "idempotency_key_mismatch",
      )
    }
    const body = existing.responseBody as { paymentAttemptId?: string } | null
    if (!body?.paymentAttemptId) return { hit: false }
    const attempt = await prisma.paymentAttempt.findUnique({
      where: { id: body.paymentAttemptId },
      include: paymentAttemptInclude,
    })
    if (!attempt) return { hit: false }
    return { hit: true, paymentAttempt: mapPaymentAttempt(attempt) }
  }

  async getInvoiceForCheckoutCheck(invoiceId: string): Promise<{
    readonly id: string
    readonly companyId: string
    readonly invoiceNumber: string
    readonly currency: string
    readonly status: InvoiceStatus
    readonly totalMinor: number
    readonly creditedMinor: number
    readonly settledMinor: number
    readonly refundedMinor: number
    readonly billingEmail: string | null
    readonly activePayerCompanyIds: readonly string[]
  } | null> {
    const prisma = getPrismaClient()
    const row = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        company: {
          select: {
            primaryEmail: true,
            billingProfile: { select: { billingEmail: true } },
          },
        },
        shipment: {
          select: {
            parties: {
              where: { active: true, role: "payer" as const },
              select: { companyId: true },
            },
          },
        },
      },
    })
    if (!row) return null
    return {
      id: row.id,
      companyId: row.companyId,
      invoiceNumber: row.invoiceNumber,
      currency: row.currency,
      status: row.status,
      totalMinor: row.totalMinor,
      creditedMinor: row.creditedMinor,
      settledMinor: row.settledMinor,
      refundedMinor: row.refundedMinor,
      billingEmail: row.company.billingProfile?.billingEmail ?? row.company.primaryEmail ?? null,
      activePayerCompanyIds: row.shipment?.parties.map((p) => p.companyId) ?? [],
    }
  }

  async createPaymentAttemptAtomic(input: {
    readonly paymentAttemptId: string
    readonly reference: string
    readonly invoiceId: string
    readonly companyId: string
    readonly initiatedById: string
    readonly provider: PaymentProviderName
    readonly providerAccountId: string
    readonly currency: string
    readonly amountMinor: number
    readonly returnUrl: string
    readonly cancelUrl: string
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly requestId: string
  }): Promise<{
    readonly paymentAttempt: PaymentAttemptInternal
    readonly idempotentReplay: boolean
  }> {
    const prisma = getPrismaClient()
    const now = new Date()
    const scopeKey = `payment_checkout:${input.invoiceId}:${input.initiatedById}:${input.idempotencyKey}`

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string
          company_id: string
          status: InvoiceStatus
          total_minor: number
          credited_minor: number
          settled_minor: number
          refunded_minor: number
        }>
      >`
        SELECT id, company_id, status, total_minor, credited_minor, settled_minor, refunded_minor
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Invoice not found.")

      const prior = await lockAndCheckIdempotency<{ paymentAttemptId?: string }>(
        tx,
        scopeKey,
        input.requestHash,
        now,
      )
      if (prior?.paymentAttemptId) {
        const existing = await tx.paymentAttempt.findUnique({
          where: { id: prior.paymentAttemptId },
          include: paymentAttemptInclude,
        })
        if (existing) {
          return { paymentAttempt: mapPaymentAttempt(existing), idempotentReplay: true }
        }
      }

      const remainingBalanceMinor = Math.max(
        0,
        Math.max(0, row.total_minor - row.credited_minor) -
          Math.max(0, row.settled_minor - row.refunded_minor),
      )
      assertCheckoutAllowed({
        status: row.status,
        remainingBalanceMinor,
        requestedAmountMinor: input.amountMinor,
      })

      await tx.paymentAttempt.create({
        data: {
          id: input.paymentAttemptId,
          reference: input.reference,
          invoiceId: row.id,
          companyId: row.company_id,
          initiatedById: input.initiatedById,
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          providerSessionId: "initializing:" + input.paymentAttemptId,
          status: "pending",
          currency: input.currency,
          amountMinor: input.amountMinor,
          checkoutUrl: "",
          returnUrl: input.returnUrl,
          cancelUrl: input.cancelUrl,
        },
      })

      await tx.paymentEvent.create({
        data: {
          paymentAttemptId: input.paymentAttemptId,
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          externalEventId: `checkout:${input.paymentAttemptId}`,
          eventType: "payment.checkout_initiated",
          status: "pending",
          amountMinor: input.amountMinor,
          currency: input.currency,
          payload: { providerAccountId: input.providerAccountId },
          occurredAt: now,
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.initiatedById,
          action: "billing.payment_checkout_started",
          resourceType: "payment_attempt",
          resourceId: input.paymentAttemptId,
          requestId: input.requestId,
          metadata: {
            invoiceId: row.id,
            provider: input.provider,
            providerAccountId: input.providerAccountId,
            amountMinor: input.amountMinor,
            currency: input.currency,
          },
        },
      })

      await saveIdempotencyResult(tx, {
        scopeKey,
        requestHash: input.requestHash,
        statusCode: 201,
        responseBody: { paymentAttemptId: input.paymentAttemptId },
        now,
      })

      const created = await tx.paymentAttempt.findUniqueOrThrow({
        where: { id: input.paymentAttemptId },
        include: paymentAttemptInclude,
      })
      return { paymentAttempt: mapPaymentAttempt(created), idempotentReplay: false }
    })
  }

  async finishCheckout(
    id: string,
    session: GatewayCheckoutSessionResult | null,
    releaseIdempotencyScopeKey?: string,
  ): Promise<PaymentAttemptInternal> {
    return getPrismaClient().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payment_attempts WHERE id=${id}::uuid FOR UPDATE`
      const row = await tx.paymentAttempt.findUniqueOrThrow({
        where: { id },
        include: paymentAttemptInclude,
      })
      if (row.checkoutUrl || (!session && row.status !== "pending")) return mapPaymentAttempt(row)
      if (!session && releaseIdempotencyScopeKey) {
        await tx.idempotencyKey.deleteMany({ where: { scopeKey: releaseIdempotencyScopeKey } })
      }
      if (
        session &&
        (row.provider !== session.provider ||
          row.providerAccountId !== session.providerAccountId ||
          (row.providerPaymentId &&
            session.providerPaymentId &&
            row.providerPaymentId !== session.providerPaymentId))
      )
        throw new ConflictError(
          "Checkout session does not match this payment.",
          "payment_account_mismatch",
        )
      const updated = await tx.paymentAttempt.update({
        where: { id },
        data: session
          ? {
              providerSessionId: session.providerSessionId,
              providerPaymentId: row.providerPaymentId ?? session.providerPaymentId,
              checkoutUrl: session.checkoutUrl,
              expiresAt: session.expiresAt,
            }
          : {
              status: "failed",
              failureCode: "checkout_unavailable",
              failureMessage: "Could not start hosted checkout.",
            },
        include: paymentAttemptInclude,
      })
      return mapPaymentAttempt(updated)
    })
  }

  async applyProviderPaymentEventAtomic(input: {
    readonly source: "webhook" | "reconcile"
    readonly provider: string
    readonly providerAccountId: string
    readonly externalEventId: string
    readonly eventType: string
    readonly paymentAttemptId: string | null
    readonly providerSessionId: string | null
    readonly providerPaymentId: string | null
    readonly targetStatus: PaymentAttemptStatus
    readonly amountMinor: number | null
    readonly currency: string | null
    readonly failureCode: string | null
    readonly failureMessage: string | null
    readonly occurredAt: Date
    readonly rawPayload: Record<string, unknown>
    readonly actorId: string | null
    readonly requestId: string
  }): Promise<{
    readonly paymentAttempt: PaymentAttemptInternal | null
    readonly duplicateWebhook: boolean
    readonly unmatchedExceptionOpened: boolean
  }> {
    const prisma = getPrismaClient()
    const now = new Date()

    const persistFailedWebhookOutsideTx = async (reason: string) => {
      if (input.source !== "webhook") return
      try {
        await prisma.webhookEvent.upsert({
          where: {
            provider_providerAccountId_externalEventId: {
              provider: input.provider,
              providerAccountId: input.providerAccountId,
              externalEventId: input.externalEventId,
            },
          },
          create: {
            provider: input.provider,
            providerAccountId: input.providerAccountId,
            externalEventId: input.externalEventId,
            eventType: input.eventType,
            status: "failed",
            payload: {
              ...input.rawPayload,
              _failureReason: reason,
            } as Prisma.InputJsonValue,
            receivedAt: now,
            processedAt: now,
          },
          update: {
            status: "failed",
            processedAt: now,
          },
        })
      } catch {
        // Best-effort durable webhook audit outside rolled-back transaction
      }
    }

    try {
      return await prisma.$transaction(async (tx) => {
        const findMatchingAttemptId = async (): Promise<string | null> => {
          if (input.paymentAttemptId) {
            const direct = await tx.paymentAttempt.findUnique({
              where: { id: input.paymentAttemptId },
              select: { id: true },
            })
            if (direct) return direct.id
          }
          if (input.providerSessionId) {
            const bySession = await tx.paymentAttempt.findUnique({
              where: {
                provider_providerAccountId_providerSessionId: {
                  providerAccountId: input.providerAccountId,
                  provider: input.provider,
                  providerSessionId: input.providerSessionId,
                },
              },
              select: { id: true },
            })
            if (bySession) return bySession.id
          }
          if (input.providerPaymentId) {
            const byPayment = await tx.paymentAttempt.findUnique({
              where: {
                provider_providerAccountId_providerPaymentId: {
                  providerAccountId: input.providerAccountId,
                  provider: input.provider,
                  providerPaymentId: input.providerPaymentId,
                },
              },
              select: { id: true },
            })
            if (byPayment) return byPayment.id
          }
          return null
        }

        if (input.source === "webhook") {
          const insertedWebhook = await tx.$executeRaw`
            INSERT INTO webhook_events (id, provider, provider_account_id, external_event_id, event_type, status, payload, processed_at, received_at)
            VALUES (
              gen_random_uuid(),
              ${input.provider},
              ${input.providerAccountId},
              ${input.externalEventId},
              ${input.eventType},
              'processed',
              ${JSON.stringify(input.rawPayload)}::jsonb,
              ${now},
              ${now}
            )
            ON CONFLICT (provider, provider_account_id, external_event_id) DO NOTHING
          `
          if (insertedWebhook === 0) {
            const matchedId = await findMatchingAttemptId()
            const attempt = matchedId
              ? await tx.paymentAttempt.findUnique({
                  where: { id: matchedId },
                  include: paymentAttemptInclude,
                })
              : null
            return {
              paymentAttempt: attempt ? mapPaymentAttempt(attempt) : null,
              duplicateWebhook: true,
              unmatchedExceptionOpened: false,
            }
          }
        }

        const targetAttemptId = await findMatchingAttemptId()
        if (!targetAttemptId) {
          if (input.source === "webhook") {
            await tx.webhookEvent.updateMany({
              where: {
                provider: input.provider,
                providerAccountId: input.providerAccountId,
                externalEventId: input.externalEventId,
              },
              data: { status: "failed", processedAt: now },
            })
          }
          await tx.$executeRaw`
            INSERT INTO payment_events (
              id, payment_attempt_id, provider, provider_account_id, external_event_id, event_type, status, amount_minor, currency, payload, occurred_at, created_at
            ) VALUES (
              gen_random_uuid(),
              NULL,
              ${input.provider},
              ${input.providerAccountId},
              ${input.externalEventId},
              ${input.eventType},
              ${`unmatched:${input.targetStatus}`},
              ${input.amountMinor},
              ${input.currency},
              ${JSON.stringify(input.rawPayload)}::jsonb,
              ${input.occurredAt},
              ${now}
            )
            ON CONFLICT (provider, provider_account_id, external_event_id) DO NOTHING
          `
          return {
            paymentAttempt: null,
            duplicateWebhook: false,
            unmatchedExceptionOpened: true,
          }
        }

        const lockedAttemptRows = await tx.$queryRaw<
          Array<{
            id: string
            reference: string
            invoice_id: string
            company_id: string
            initiated_by_id: string
            provider: string
            provider_account_id: string
            provider_session_id: string
            provider_payment_id: string | null
            status: PaymentAttemptStatus
            currency: string
            amount_minor: number
            settlement_id: string | null
            failure_code: string | null
            failure_message: string | null
          }>
        >`
          SELECT
            id,
            reference,
            invoice_id,
            company_id,
            initiated_by_id,
            provider,
            provider_account_id,
            provider_session_id,
            provider_payment_id,
            status,
            currency,
            amount_minor,
            settlement_id,
            failure_code,
            failure_message
          FROM payment_attempts
          WHERE id = ${targetAttemptId}::uuid
          FOR UPDATE
        `
        const attempt = lockedAttemptRows[0]
        if (!attempt) {
          return { paymentAttempt: null, duplicateWebhook: false, unmatchedExceptionOpened: false }
        }

        await tx.$executeRaw`
          INSERT INTO payment_events (
            id, payment_attempt_id, provider, provider_account_id, external_event_id, event_type, status, amount_minor, currency, payload, occurred_at, created_at
          ) VALUES (
            gen_random_uuid(),
            ${attempt.id}::uuid,
            ${input.provider},
            ${input.providerAccountId},
            ${input.externalEventId},
            ${input.eventType},
            ${input.targetStatus},
            ${input.amountMinor},
            ${input.currency},
            ${JSON.stringify(input.rawPayload)}::jsonb,
            ${input.occurredAt},
            ${now}
          )
          ON CONFLICT (provider, provider_account_id, external_event_id) DO NOTHING
        `

        if (
          attempt.provider !== input.provider ||
          attempt.provider_account_id !== input.providerAccountId
        )
          throw new ConflictError(
            "Payment result belongs to a different provider account.",
            "payment_account_mismatch",
          )
        if (
          (input.providerSessionId &&
            !attempt.provider_session_id.startsWith("initializing:") &&
            input.providerSessionId !== attempt.provider_session_id) ||
          (input.providerPaymentId &&
            attempt.provider_payment_id &&
            input.providerPaymentId !== attempt.provider_payment_id)
        ) {
          throw new ConflictError(
            "Payment result does not match the original checkout.",
            "payment_reference_mismatch",
          )
        }
        const effectivePaymentId = input.providerPaymentId ?? attempt.provider_payment_id
        const canTransition = shouldTransitionPaymentStatus(attempt.status, input.targetStatus)

        if (!canTransition) {
          if (effectivePaymentId && effectivePaymentId !== attempt.provider_payment_id) {
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: { providerPaymentId: effectivePaymentId },
            })
          }
          const refreshed = await tx.paymentAttempt.findUniqueOrThrow({
            where: { id: attempt.id },
            include: paymentAttemptInclude,
          })
          return {
            paymentAttempt: mapPaymentAttempt(refreshed),
            duplicateWebhook: false,
            unmatchedExceptionOpened: false,
          }
        }

        let unmatchedExceptionOpened = false

        if (input.targetStatus === "succeeded" && attempt.settlement_id === null) {
          const lockedInv = await tx.$queryRaw<
            Array<{
              id: string
              company_id: string
              invoice_number: string
              shipment_id: string | null
              booking_id: string | null
              currency: string
              status: InvoiceStatus
              total_minor: number
              settled_minor: number
              credited_minor: number
              refunded_minor: number
            }>
          >`
          SELECT
            id,
            company_id,
            invoice_number,
            shipment_id,
            booking_id,
            currency,
            status,
            total_minor,
            settled_minor,
            credited_minor,
            refunded_minor
          FROM invoices
          WHERE id = ${attempt.invoice_id}::uuid
          FOR UPDATE
        `
          const inv = lockedInv[0]
          if (!inv) throw new NotFoundError("Invoice not found.")

          const netSettledMinor = Math.max(0, inv.settled_minor - inv.refunded_minor)
          const remainingBalance = Math.max(
            0,
            Math.max(0, inv.total_minor - inv.credited_minor) - netSettledMinor,
          )
          const missingProviderAmounts = input.amountMinor === null || input.currency === null
          const capturedMinor = input.amountMinor ?? 0
          const capturedCurrency = (input.currency ?? "").toUpperCase()
          const amountMismatch =
            missingProviderAmounts ||
            capturedMinor !== attempt.amount_minor ||
            capturedCurrency !== inv.currency.toUpperCase()
          const overBalance =
            inv.status === "draft" ||
            inv.status === "void" ||
            inv.status === "paid" ||
            attempt.amount_minor > remainingBalance

          if (amountMismatch || overBalance) {
            const discrepancyReason = missingProviderAmounts
              ? `${attempt.reference}: Provider did not report verified capture amount or currency (expected ${formatMinorAmount(inv.currency, attempt.amount_minor)}).`
              : amountMismatch
                ? `${attempt.reference}: Provider settled ${formatMinorAmount(capturedCurrency, capturedMinor)} but expected ${formatMinorAmount(inv.currency, attempt.amount_minor)}.`
                : `${attempt.reference}: Online capture of ${formatMinorAmount(inv.currency, attempt.amount_minor)} arrived after ${inv.invoice_number} only had ${formatMinorAmount(inv.currency, remainingBalance)} remaining.`

            const dedupeKey = `unmatched_settlement:payment_attempt:${attempt.id}`
            await tx.exceptionItem.upsert({
              where: { activeDedupeKey: dedupeKey },
              create: {
                companyId: attempt.company_id,
                shipmentId: inv.shipment_id,
                bookingId: inv.booking_id,
                exceptionType: "unmatched_settlement",
                activeDedupeKey: dedupeKey,
                reason: discrepancyReason,
                status: "open",
                nextAction:
                  "Review duplicate or mismatched online payment capture and initiate a refund if needed.",
              },
              update: {
                reason: discrepancyReason,
                status: "open",
              },
            })

            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: "succeeded",
                providerPaymentId: effectivePaymentId,
                settledAt: input.occurredAt,
                failureCode: amountMismatch ? "capture_discrepancy" : "unmatched_settlement",
                failureMessage: discrepancyReason,
              },
            })

            await tx.auditEvent.create({
              data: {
                companyId: attempt.company_id,
                actorId: input.actorId,
                action: "billing.payment_unmatched_exception",
                resourceType: "payment_attempt",
                resourceId: attempt.id,
                requestId: input.requestId,
                metadata: {
                  invoiceId: inv.id,
                  invoiceNumber: inv.invoice_number,
                  reason: discrepancyReason,
                },
              },
            })
            unmatchedExceptionOpened = true
          } else {
            const { nextStatus, nextRemainingMinor } = assertSettlementAllowed({
              status: inv.status,
              remainingBalanceMinor: remainingBalance,
              amountMinor: attempt.amount_minor,
            })

            const recipient = await resolveInvoiceBillingRecipient(
              tx,
              inv.company_id,
              inv.shipment_id,
            )
            const extRef = effectivePaymentId ?? attempt.provider_session_id

            const settlement = await tx.settlement.create({
              data: {
                reference: generateBillingReference("STL"),
                invoiceId: inv.id,
                companyId: inv.company_id,
                amountMinor: attempt.amount_minor,
                currency: inv.currency,
                method: "online_checkout",
                externalReference: extRef,
                evidenceNotes: `Verified ${attempt.provider} payment (${attempt.provider_account_id}) via ${input.source}.`,
                settledAt: input.occurredAt,
                recordedById: input.actorId ?? attempt.initiated_by_id,
              },
            })

            const receipt = await tx.receipt.create({
              data: {
                reference: generateBillingReference("RCT"),
                settlementId: settlement.id,
                invoiceId: inv.id,
                companyId: inv.company_id,
                invoiceNumberSnapshot: inv.invoice_number,
                billingNameSnapshot: recipient.billingName,
                currency: inv.currency,
                amountMinor: attempt.amount_minor,
                invoiceTotalMinorSnapshot: inv.total_minor,
                remainingBalanceMinorSnapshot: nextRemainingMinor,
                methodSnapshot: "online_checkout",
                externalReferenceSnapshot: extRef,
                issuedAt: now,
              },
            })

            await tx.invoice.update({
              where: { id: inv.id },
              data: {
                settledMinor: inv.settled_minor + attempt.amount_minor,
                status: nextStatus,
              },
            })

            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: "succeeded",
                providerPaymentId: effectivePaymentId,
                settledAt: input.occurredAt,
                settlementId: settlement.id,
                failureCode: null,
                failureMessage: null,
              },
            })

            if (recipient.userIds.length > 0) {
              await tx.notification.createMany({
                data: recipient.userIds.map((userId) => ({
                  userId,
                  companyId: inv.company_id,
                  title: `Online payment confirmed for ${inv.invoice_number}`,
                  body: `Captured ${formatMinorAmount(inv.currency, attempt.amount_minor)} (Receipt ${receipt.reference}). Remaining balance: ${formatMinorAmount(inv.currency, nextRemainingMinor)}.`,
                  resourceType: "receipt",
                  resourceId: receipt.id,
                  reference: receipt.reference,
                })),
              })
            }

            await tx.outboxEvent.create({
              data: {
                eventType: BILLING_EVENT_TYPES.NOTIFY_PAYMENT_SUCCEEDED,
                aggregateType: "payment_attempt",
                aggregateId: attempt.id,
                payload: {
                  paymentAttemptId: attempt.id,
                  paymentReference: attempt.reference,
                  invoiceId: inv.id,
                  invoiceNumber: inv.invoice_number,
                  receiptReference: receipt.reference,
                  currency: inv.currency,
                  amountMinor: attempt.amount_minor,
                  remainingBalanceMinor: nextRemainingMinor,
                  customerEmail: recipient.email,
                  companyName: recipient.billingName,
                },
              },
            })

            await tx.auditEvent.create({
              data: {
                companyId: inv.company_id,
                actorId: input.actorId,
                action: "billing.payment_succeeded",
                resourceType: "payment_attempt",
                resourceId: attempt.id,
                requestId: input.requestId,
                metadata: {
                  invoiceId: inv.id,
                  settlementId: settlement.id,
                  receiptId: receipt.id,
                  provider: attempt.provider,
                  amountMinor: attempt.amount_minor,
                  source: input.source,
                },
              },
            })
          }
        } else {
          await tx.paymentAttempt.update({
            where: { id: attempt.id },
            data: {
              status: input.targetStatus,
              providerPaymentId: effectivePaymentId,
              failureCode: input.failureCode ?? attempt.failure_code,
              failureMessage: input.failureMessage ?? attempt.failure_message,
            },
          })

          if (input.targetStatus === "failed") {
            const inv = await tx.invoice.findUnique({
              where: { id: attempt.invoice_id },
              select: { invoiceNumber: true, shipmentId: true },
            })
            const recipient = await resolveInvoiceBillingRecipient(
              tx,
              attempt.company_id,
              inv?.shipmentId ?? null,
            )

            if (recipient.userIds.length > 0) {
              await tx.notification.createMany({
                data: recipient.userIds.map((userId) => ({
                  userId,
                  companyId: attempt.company_id,
                  title: `Online payment failed for ${inv?.invoiceNumber ?? attempt.reference}`,
                  body:
                    input.failureMessage ??
                    "The payment provider declined or could not complete this checkout attempt.",
                  resourceType: "payment_attempt",
                  resourceId: attempt.id,
                  reference: attempt.reference,
                })),
              })
            }

            await tx.outboxEvent.create({
              data: {
                eventType: BILLING_EVENT_TYPES.NOTIFY_PAYMENT_FAILED,
                aggregateType: "payment_attempt",
                aggregateId: attempt.id,
                payload: {
                  paymentAttemptId: attempt.id,
                  paymentReference: attempt.reference,
                  invoiceId: attempt.invoice_id,
                  invoiceNumber: inv?.invoiceNumber ?? attempt.reference,
                  currency: attempt.currency,
                  amountMinor: attempt.amount_minor,
                  failureMessage:
                    input.failureMessage ?? "Provider declined or cancelled the checkout.",
                  customerEmail: recipient.email,
                  companyName: recipient.billingName,
                },
              },
            })
          }

          await tx.auditEvent.create({
            data: {
              companyId: attempt.company_id,
              actorId: input.actorId,
              action: `billing.payment_${input.targetStatus}`,
              resourceType: "payment_attempt",
              resourceId: attempt.id,
              requestId: input.requestId,
              metadata: {
                provider: attempt.provider,
                targetStatus: input.targetStatus,
                failureCode: input.failureCode,
                source: input.source,
              },
            },
          })
        }

        const refreshed = await tx.paymentAttempt.findUniqueOrThrow({
          where: { id: attempt.id },
          include: paymentAttemptInclude,
        })

        return {
          paymentAttempt: mapPaymentAttempt(refreshed),
          duplicateWebhook: false,
          unmatchedExceptionOpened,
        }
      })
    } catch (error) {
      await persistFailedWebhookOutsideTx(
        error instanceof Error ? error.message : "Payment webhook transaction failed.",
      )
      throw error
    }
  }

  async createRefundRequestAtomic(input: {
    readonly invoiceId: string
    readonly paymentAttemptId: string | null
    readonly requestedAmountMinor: number
    readonly offlineSettlement?: boolean
    readonly reason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly refund: RefundRequestInternal; readonly idempotentReplay: boolean }> {
    const prisma = getPrismaClient()
    const now = new Date()
    const scopeKey =
      input.idempotencyKey && input.requestHash
        ? `refund_create:${input.invoiceId}:${input.actorId}:${input.idempotencyKey}`
        : null

    return prisma.$transaction(async (tx) => {
      if (scopeKey && input.requestHash) {
        const prior = await lockAndCheckIdempotency<{ refundId?: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (prior?.refundId) {
          const existing = await tx.refundRequest.findUnique({
            where: { id: prior.refundId },
            include: refundRequestInclude,
          })
          if (existing) {
            return { refund: mapRefundRequest(existing), idempotentReplay: true }
          }
        }
      }

      const lockedInv = await tx.$queryRaw<
        Array<{
          id: string
          company_id: string
          currency: string
          settled_minor: number
          refunded_minor: number
        }>
      >`
        SELECT id, company_id, currency, settled_minor, refunded_minor
        FROM invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const inv = lockedInv[0]
      if (!inv) throw new NotFoundError("Invoice not found.")

      const attemptRow = await resolveRefundSource(
        tx,
        inv,
        input.paymentAttemptId,
        input.requestedAmountMinor,
        undefined,
        input.offlineSettlement,
      )
      const created = await tx.refundRequest.create({
        data: {
          reference: generateBillingReference("RFD"),
          invoiceId: inv.id,
          companyId: inv.company_id,
          paymentAttemptId: attemptRow?.id ?? null,
          requestedById: input.actorId,
          currency: inv.currency,
          requestedAmountMinor: input.requestedAmountMinor,
          reason: input.reason.trim(),
          status: "requested",
        },
        include: refundRequestInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: inv.company_id,
          actorId: input.actorId,
          action: "billing.refund_requested",
          resourceType: "refund_request",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            invoiceId: inv.id,
            paymentAttemptId: attemptRow?.id ?? null,
            requestedAmountMinor: input.requestedAmountMinor,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: { refundId: created.id },
          now,
        })
      }

      return { refund: mapRefundRequest(created), idempotentReplay: false }
    })
  }

  async listRefundsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly invoiceId?: string
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{
    readonly items: readonly RefundRequestInternal[]
    readonly nextCursor: string | null
  }> {
    const prisma = getPrismaClient()
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }

    const scopeWhere: Prisma.RefundRequestWhereInput = input.isStaff
      ? { companyId: { in: [...input.companyIds] } }
      : {
          OR: [
            {
              invoice: {
                shipment: {
                  parties: {
                    some: { companyId: { in: [...input.companyIds] }, active: true, role: "payer" },
                  },
                },
              },
            },
            {
              AND: [
                { companyId: { in: [...input.companyIds] } },
                {
                  NOT: {
                    invoice: {
                      shipment: {
                        parties: {
                          some: {
                            active: true,
                            role: "payer",
                            companyId: { notIn: [...input.companyIds] },
                          },
                        },
                      },
                    },
                  },
                },
              ],
            },
          ],
        }

    const cursorWhere: Prisma.RefundRequestWhereInput | undefined = input.cursor
      ? {
          OR: [
            { createdAt: { lt: input.cursor.createdAt } },
            { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
          ],
        }
      : undefined

    const rows = await prisma.refundRequest.findMany({
      where: {
        AND: [
          scopeWhere,
          ...(input.invoiceId ? [{ invoiceId: input.invoiceId }] : []),
          ...(cursorWhere ? [cursorWhere] : []),
        ],
      },
      include: refundRequestInclude,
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

    return { items: pageRows.map(mapRefundRequest), nextCursor }
  }

  async findRefundById(refundId: string): Promise<RefundRequestInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.refundRequest.findUnique({
      where: { id: refundId },
      include: refundRequestInclude,
    })
    return row ? mapRefundRequest(row) : null
  }

  async prepareRefundAtomic(input: {
    readonly refundId: string
    readonly approvedAmountMinor: number
    readonly decisionNote: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<RefundRequestInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string
          invoice_id: string
          company_id: string
          payment_attempt_id: string | null
          status: string
          requested_amount_minor: number
        }>
      >`
        SELECT id, invoice_id, company_id, payment_attempt_id, status, requested_amount_minor
        FROM refund_requests
        WHERE id = ${input.refundId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Refund request not found.")
      if (row.status !== "requested" && row.status !== "under_review") {
        throw new ConflictError(
          `Refund request cannot be prepared in status ${row.status}.`,
          "refund_invalid_status",
        )
      }
      if (input.approvedAmountMinor > row.requested_amount_minor) {
        throw new ConflictError(
          `Prepared refund amount (${input.approvedAmountMinor}) exceeds requested amount (${row.requested_amount_minor}).`,
          "refund_exceeds_requested",
        )
      }

      const lockedInv = await tx.$queryRaw<
        Array<{ id: string; settled_minor: number; refunded_minor: number }>
      >`
        SELECT id, settled_minor, refunded_minor
        FROM invoices
        WHERE id = ${row.invoice_id}::uuid
        FOR UPDATE
      `
      const inv = lockedInv[0]
      if (!inv) throw new NotFoundError("Invoice not found.")

      const attemptRow = await resolveRefundSource(
        tx,
        inv,
        row.payment_attempt_id,
        input.approvedAmountMinor,
        row.id,
      )
      const updated = await tx.refundRequest.update({
        where: { id: row.id },
        data: {
          status: "under_review",
          paymentAttemptId: attemptRow?.id ?? null,
          approvedAmountMinor: input.approvedAmountMinor,
          decisionNote: input.decisionNote.trim(),
          preparedById: input.actorId,
          preparedAt: now,
        },
        include: refundRequestInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.refund_prepared",
          resourceType: "refund_request",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: {
            invoiceId: row.invoice_id,
            approvedAmountMinor: input.approvedAmountMinor,
          },
        },
      })

      return mapRefundRequest(updated)
    })
  }

  async declineRefundAtomic(input: {
    readonly refundId: string
    readonly decisionNote: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<RefundRequestInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          invoice_id: string
          company_id: string
          status: string
        }>
      >`
        SELECT id, reference, invoice_id, company_id, status
        FROM refund_requests
        WHERE id = ${input.refundId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Refund request not found.")
      if (
        row.status === "approved" ||
        row.status === "succeeded" ||
        row.status === "declined" ||
        row.status === "processing"
      ) {
        throw new ConflictError(
          `Cannot decline refund request in status ${row.status}.`,
          "refund_invalid_status",
        )
      }

      const updated = await tx.refundRequest.update({
        where: { id: row.id },
        data: {
          status: "declined",
          decisionNote: input.decisionNote.trim(),
          decidedAt: now,
        },
        include: refundRequestInclude,
      })

      const [inv, recipient] = await Promise.all([
        tx.invoice.findUnique({ where: { id: row.invoice_id }, select: { invoiceNumber: true } }),
        resolveCompanyBillingRecipient(tx, row.company_id),
      ])

      if (recipient.userIds.length > 0) {
        await tx.notification.createMany({
          data: recipient.userIds.map((userId) => ({
            userId,
            companyId: row.company_id,
            title: `Refund ${row.reference} declined`,
            body: input.decisionNote.trim(),
            resourceType: "refund_request",
            resourceId: row.id,
            reference: row.reference,
          })),
        })
      }

      await tx.outboxEvent.create({
        data: {
          eventType: BILLING_EVENT_TYPES.NOTIFY_REFUND_UPDATED,
          aggregateType: "refund_request",
          aggregateId: row.id,
          payload: {
            refundId: row.id,
            refundReference: row.reference,
            invoiceNumber: inv?.invoiceNumber ?? row.reference,
            status: "declined",
            decisionNote: input.decisionNote.trim(),
            customerEmail: recipient.email,
            companyName: recipient.billingName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.refund_declined",
          resourceType: "refund_request",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: { decisionNote: input.decisionNote.trim() },
        },
      })

      return mapRefundRequest(updated)
    })
  }

  async reserveApprovedRefundForExecutionAtomic(input: {
    readonly refundId: string
    readonly expectedApprovedAmountMinor?: number
    readonly decisionNote: string
    readonly fallbackProviderAccountId: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{
    readonly refund: RefundRequestInternal
    readonly transactionId: string | null
    readonly idempotentReplay: boolean
    readonly paymentAttemptId: string | null
    readonly provider: string | null
    readonly providerAccountId: string | null
    readonly providerPaymentId: string | null
    readonly approvedAmountMinor: number
    readonly currency: string
  }> {
    const prisma = getPrismaClient()
    const now = new Date()
    const scopeKey =
      input.idempotencyKey && input.requestHash
        ? `refund_approve:${input.refundId}:${input.actorId}:${input.idempotencyKey}`
        : null

    return prisma.$transaction(async (tx) => {
      if (scopeKey && input.requestHash) {
        const prior = await lockAndCheckIdempotency<{ transactionId?: string }>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (prior) {
          const existing = await tx.refundRequest.findUniqueOrThrow({
            where: { id: input.refundId },
            include: refundRequestInclude,
          })
          return {
            refund: mapRefundRequest(existing),
            transactionId: prior.transactionId ?? null,
            idempotentReplay: true,
            paymentAttemptId: existing.paymentAttemptId,
            provider: null,
            providerAccountId: null,
            providerPaymentId: null,
            approvedAmountMinor: existing.approvedAmountMinor,
            currency: existing.currency,
          }
        }
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          invoice_id: string
          company_id: string
          payment_attempt_id: string | null
          currency: string
          requested_amount_minor: number
          approved_amount_minor: number
          status: string
          prepared_by_id: string | null
        }>
      >`
        SELECT
          id,
          invoice_id,
          company_id,
          payment_attempt_id,
          currency,
          requested_amount_minor,
          approved_amount_minor,
          status,
          prepared_by_id
        FROM refund_requests
        WHERE id = ${input.refundId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Refund request not found.")

      if (row.status === "succeeded" || row.status === "processing" || row.status === "approved") {
        throw new ConflictError(
          `Refund request has already been ${row.status}.`,
          "refund_already_approved",
        )
      }
      if (row.status !== "under_review" || !row.prepared_by_id || row.approved_amount_minor <= 0) {
        throw new ConflictError(
          "A finance specialist must prepare the refund amount before a second finance lead approves it.",
          "refund_not_prepared",
        )
      }

      assertDistinctFinanceApprover({
        preparedById: row.prepared_by_id,
        approverId: input.actorId,
        actionLabel: "refund approval",
      })

      if (
        input.expectedApprovedAmountMinor !== undefined &&
        input.expectedApprovedAmountMinor !== row.approved_amount_minor
      ) {
        throw new ConflictError(
          `Approver cannot alter the prepared refund amount (${row.approved_amount_minor}). Prepare a new amount first.`,
          "refund_amount_immutable_on_approval",
        )
      }

      const lockedInv = await tx.$queryRaw<
        Array<{ id: string; settled_minor: number; refunded_minor: number }>
      >`
        SELECT id, settled_minor, refunded_minor
        FROM invoices
        WHERE id = ${row.invoice_id}::uuid
        FOR UPDATE
      `
      const inv = lockedInv[0]
      if (!inv) throw new NotFoundError("Invoice not found.")

      const attempt = await resolveRefundSource(
        tx,
        inv,
        row.payment_attempt_id,
        row.approved_amount_minor,
        row.id,
      )
      if (attempt && !attempt.providerPaymentId)
        throw new ConflictError(
          "Reconcile the payment before issuing a refund.",
          "payment_reference_missing",
        )
      const txProvider = attempt?.provider ?? "manual"
      const txProviderAccountId = attempt?.providerAccountId ?? input.fallbackProviderAccountId

      const refundTx = await tx.refundTransaction.create({
        data: {
          reference: generateBillingReference("RFX"),
          refundRequestId: row.id,
          invoiceId: row.invoice_id,
          companyId: row.company_id,
          paymentAttemptId: attempt?.id ?? null,
          provider: txProvider,
          providerAccountId: txProviderAccountId,
          currency: row.currency,
          amountMinor: row.approved_amount_minor,
          status: "pending",
          executedById: input.actorId,
        },
      })

      const updated = await tx.refundRequest.update({
        where: { id: row.id },
        data: {
          status: "processing",
          paymentAttemptId: attempt?.id ?? null,
          approvedById: input.actorId,
          approvedAt: now,
          decisionNote: input.decisionNote.trim(),
        },
        include: refundRequestInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "billing.refund_approved_for_execution",
          resourceType: "refund_request",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: {
            refundTransactionId: refundTx.id,
            approvedAmountMinor: row.approved_amount_minor,
            provider: txProvider,
          },
        },
      })

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 200,
          responseBody: { refundId: row.id, transactionId: refundTx.id },
          now,
        })
      }

      return {
        refund: mapRefundRequest(updated),
        transactionId: refundTx.id,
        idempotentReplay: false,
        paymentAttemptId: attempt?.id ?? null,
        provider: attempt?.provider ?? null,
        providerAccountId: attempt?.providerAccountId ?? null,
        providerPaymentId: attempt?.providerPaymentId ?? null,
        approvedAmountMinor: row.approved_amount_minor,
        currency: row.currency,
      }
    })
  }

  async applyProviderRefundResultAtomic(input: {
    readonly source: "webhook" | "reconcile" | "execution"
    readonly provider: string
    readonly providerAccountId: string
    readonly externalEventId: string | null
    readonly eventType: string
    readonly refundRequestId: string | null
    readonly refundTransactionId: string | null
    readonly providerRefundId: string | null
    readonly targetStatus: "pending" | "succeeded" | "failed"
    readonly amountMinor: number | null
    readonly currency: string | null
    readonly failureCode: string | null
    readonly failureMessage: string | null
    readonly occurredAt: Date
    readonly rawPayload: Record<string, unknown>
    readonly actorId: string | null
    readonly requestId: string
  }): Promise<{
    readonly refund: RefundRequestInternal | null
    readonly duplicateWebhook: boolean
  }> {
    const prisma = getPrismaClient()
    const now = new Date()

    const persistFailedWebhookOutsideTx = async (reason: string) => {
      if (input.source !== "webhook" || !input.externalEventId) return
      try {
        await prisma.webhookEvent.upsert({
          where: {
            provider_providerAccountId_externalEventId: {
              provider: input.provider,
              providerAccountId: input.providerAccountId,
              externalEventId: input.externalEventId,
            },
          },
          create: {
            provider: input.provider,
            providerAccountId: input.providerAccountId,
            externalEventId: input.externalEventId,
            eventType: input.eventType,
            status: "failed",
            payload: {
              ...input.rawPayload,
              _failureReason: reason,
            } as Prisma.InputJsonValue,
            receivedAt: now,
            processedAt: now,
          },
          update: {
            status: "failed",
            processedAt: now,
          },
        })
      } catch {
        // Best-effort durable webhook audit outside rolled-back transaction
      }
    }

    try {
      return await prisma.$transaction(async (tx) => {
        const findTargetTransaction = async (): Promise<{
          id: string
          refundRequestId: string
        } | null> => {
          if (input.refundTransactionId) {
            const byId = await tx.refundTransaction.findUnique({
              where: { id: input.refundTransactionId },
              select: { id: true, refundRequestId: true },
            })
            if (byId) return byId
          }
          if (input.providerRefundId) {
            const byProvider = await tx.refundTransaction.findUnique({
              where: {
                provider_providerAccountId_providerRefundId: {
                  providerAccountId: input.providerAccountId,
                  provider: input.provider,
                  providerRefundId: input.providerRefundId,
                },
              },
              select: { id: true, refundRequestId: true },
            })
            if (byProvider) return byProvider
          }
          if (input.refundRequestId) {
            const latestForRequest = await tx.refundTransaction.findFirst({
              where: { refundRequestId: input.refundRequestId },
              orderBy: [{ createdAt: "desc" }],
              select: { id: true, refundRequestId: true },
            })
            if (latestForRequest) return latestForRequest
          }
          return null
        }

        if (input.source === "webhook" && input.externalEventId) {
          const insertedWebhook = await tx.$executeRaw`
            INSERT INTO webhook_events (id, provider, provider_account_id, external_event_id, event_type, status, payload, processed_at, received_at)
            VALUES (
              gen_random_uuid(),
              ${input.provider},
              ${input.providerAccountId},
              ${input.externalEventId},
              ${input.eventType},
              'processed',
              ${JSON.stringify(input.rawPayload)}::jsonb,
              ${now},
              ${now}
            )
            ON CONFLICT (provider, provider_account_id, external_event_id) DO NOTHING
          `
          if (insertedWebhook === 0) {
            const target = await findTargetTransaction()
            const existing = target
              ? await tx.refundRequest.findUnique({
                  where: { id: target.refundRequestId },
                  include: refundRequestInclude,
                })
              : null
            return {
              refund: existing ? mapRefundRequest(existing) : null,
              duplicateWebhook: true,
            }
          }
        }

        const target = await findTargetTransaction()
        if (!target) {
          if (input.source === "webhook" && input.externalEventId) {
            await tx.webhookEvent.updateMany({
              where: {
                provider: input.provider,
                providerAccountId: input.providerAccountId,
                externalEventId: input.externalEventId,
              },
              data: { status: "failed", processedAt: now },
            })
          }
          return { refund: null, duplicateWebhook: false }
        }

        const lockedTxRows = await tx.$queryRaw<
          Array<{
            id: string
            refund_request_id: string
            invoice_id: string
            company_id: string
            payment_attempt_id: string | null
            amount_minor: number
            status: string
            provider: string
            provider_account_id: string
            currency: string
            failure_code: string | null
            provider_refund_id: string | null
          }>
        >`
        SELECT
          id,
          refund_request_id,
          invoice_id,
          company_id,
          payment_attempt_id,
          amount_minor,
          status,
          provider,provider_account_id,currency,failure_code,provider_refund_id
        FROM refund_transactions
        WHERE id = ${target.id}::uuid
        FOR UPDATE
      `
        const refundTx = lockedTxRows[0]
        if (!refundTx) return { refund: null, duplicateWebhook: false }

        const lockedReqRows = await tx.$queryRaw<
          Array<{ id: string; reference: string; status: string; company_id: string }>
        >`
        SELECT id, reference, status, company_id
        FROM refund_requests
        WHERE id = ${refundTx.refund_request_id}::uuid
        FOR UPDATE
      `
        const refundReq = lockedReqRows[0]
        if (!refundReq) return { refund: null, duplicateWebhook: false }

        if (
          refundTx.provider !== input.provider ||
          refundTx.provider_account_id !== input.providerAccountId ||
          (input.refundTransactionId && input.refundTransactionId !== refundTx.id) ||
          (input.refundRequestId && input.refundRequestId !== refundReq.id) ||
          (input.providerRefundId &&
            refundTx.provider_refund_id &&
            refundTx.provider_refund_id !== input.providerRefundId)
        ) {
          throw new ConflictError(
            "Refund result does not match the reserved transaction.",
            "refund_reference_mismatch",
          )
        }
        if (refundTx.status !== "pending") {
          const refreshed = await tx.refundRequest.findUniqueOrThrow({
            where: { id: refundReq.id },
            include: refundRequestInclude,
          })
          return { refund: mapRefundRequest(refreshed), duplicateWebhook: false }
        }

        const mismatch =
          input.targetStatus === "succeeded" &&
          (input.amountMinor !== refundTx.amount_minor ||
            input.currency?.toUpperCase() !== refundTx.currency.toUpperCase() ||
            !(input.providerRefundId || refundTx.provider_refund_id))
        if (input.targetStatus === "pending" || mismatch) {
          const failureCode = mismatch ? "refund_result_mismatch" : input.failureCode
          const failureMessage = mismatch
            ? "Verify the provider refund amount, currency and reference before settlement."
            : input.failureMessage
          if (failureCode && failureCode !== refundTx.failure_code)
            await tx.auditEvent.create({
              data: {
                companyId: refundReq.company_id,
                actorId: input.actorId,
                action: "billing.refund_requires_reconciliation",
                resourceType: "refund_request",
                resourceId: refundReq.id,
                requestId: input.requestId,
                metadata: {
                  refundTransactionId: refundTx.id,
                  failureCode,
                  reportedAmountMinor: input.amountMinor,
                  reportedCurrency: input.currency,
                },
              },
            })
          await tx.refundTransaction.update({
            where: { id: refundTx.id },
            data: {
              failureCode,
              failureMessage,
              providerRefundId: input.providerRefundId ?? refundTx.provider_refund_id,
            },
          })
        } else if (input.targetStatus === "succeeded") {
          const lockedInv = await tx.$queryRaw<
            Array<{
              id: string
              invoice_number: string
              currency: string
              status: InvoiceStatus
              total_minor: number
              credited_minor: number
              settled_minor: number
              refunded_minor: number
            }>
          >`
          SELECT id, invoice_number, currency, status, total_minor, credited_minor, settled_minor, refunded_minor
          FROM invoices
          WHERE id = ${refundTx.invoice_id}::uuid
          FOR UPDATE
        `
          const inv = lockedInv[0]
          if (!inv) throw new NotFoundError("Invoice not found.")

          const applyMinor = refundTx.amount_minor
          const capture = refundTx.payment_attempt_id
            ? await tx.paymentAttempt.findUniqueOrThrow({
                where: { id: refundTx.payment_attempt_id },
                select: { settlementId: true, amountMinor: true, refundedMinor: true },
              })
            : null
          const unmatched = !!capture && !capture.settlementId
          const nextInvoiceRefundedMinor = inv.refunded_minor + (unmatched ? 0 : applyMinor)
          const { nextStatus } = unmatched
            ? { nextStatus: inv.status }
            : resolveInvoiceStatusAfterBalanceChange({
                totalMinor: inv.total_minor,
                creditedMinor: inv.credited_minor,
                settledMinor: inv.settled_minor,
                refundedMinor: nextInvoiceRefundedMinor,
                currentStatus: inv.status,
              })

          await tx.refundTransaction.update({
            where: { id: refundTx.id },
            data: {
              status: "succeeded",
              providerRefundId: input.providerRefundId ?? refundTx.provider_refund_id,
              settledAt: input.occurredAt,
              failureCode: null,
              failureMessage: null,
            },
          })

          await tx.refundRequest.update({
            where: { id: refundReq.id },
            data: {
              status: "succeeded",
              refundedMinor: applyMinor,
              decidedAt: input.occurredAt,
            },
          })

          if (!unmatched)
            await tx.invoice.update({
              where: { id: inv.id },
              data: {
                refundedMinor: nextInvoiceRefundedMinor,
                status: nextStatus,
              },
            })

          if (refundTx.payment_attempt_id) {
            if (
              unmatched &&
              capture &&
              capture.refundedMinor + applyMinor === capture.amountMinor
            ) {
              await tx.exceptionItem.updateMany({
                where: {
                  activeDedupeKey:
                    "unmatched_settlement:payment_attempt:" + refundTx.payment_attempt_id,
                },
                data: {
                  activeDedupeKey: null,
                  status: "resolved",
                  resolvedAt: now,
                  resolvedById: input.actorId,
                  nextAction: null,
                },
              })
            }
            await tx.paymentAttempt.update({
              where: { id: refundTx.payment_attempt_id },
              data: {
                refundedMinor: { increment: applyMinor },
              },
            })
          }

          const recipient = await resolveCompanyBillingRecipient(tx, refundReq.company_id)
          if (recipient.userIds.length > 0) {
            await tx.notification.createMany({
              data: recipient.userIds.map((userId) => ({
                userId,
                companyId: refundReq.company_id,
                title: `Refund ${refundReq.reference} completed`,
                body: `Refunded ${formatMinorAmount(inv.currency, applyMinor)} on invoice ${inv.invoice_number}.`,
                resourceType: "refund_request",
                resourceId: refundReq.id,
                reference: refundReq.reference,
              })),
            })
          }

          await tx.outboxEvent.create({
            data: {
              eventType: BILLING_EVENT_TYPES.NOTIFY_REFUND_UPDATED,
              aggregateType: "refund_request",
              aggregateId: refundReq.id,
              payload: {
                refundId: refundReq.id,
                refundReference: refundReq.reference,
                invoiceNumber: inv.invoice_number,
                status: "succeeded",
                currency: inv.currency,
                amountMinor: applyMinor,
                customerEmail: recipient.email,
                companyName: recipient.billingName,
              },
            },
          })

          await tx.auditEvent.create({
            data: {
              companyId: refundReq.company_id,
              actorId: input.actorId,
              action: "billing.refund_succeeded",
              resourceType: "refund_request",
              resourceId: refundReq.id,
              requestId: input.requestId,
              metadata: {
                refundTransactionId: refundTx.id,
                providerRefundId: input.providerRefundId ?? refundTx.provider_refund_id,
                amountMinor: applyMinor,
                nextInvoiceStatus: nextStatus,
              },
            },
          })
        } else if (input.targetStatus === "failed") {
          await tx.refundTransaction.update({
            where: { id: refundTx.id },
            data: {
              status: "failed",
              providerRefundId: input.providerRefundId ?? refundTx.provider_refund_id,
              failureCode: input.failureCode ?? "refund_failed",
              failureMessage: input.failureMessage ?? "Provider rejected refund.",
            },
          })

          await tx.refundRequest.update({
            where: { id: refundReq.id },
            data: {
              status: "failed",
              decidedAt: input.occurredAt,
            },
          })

          const [inv, recipient] = await Promise.all([
            tx.invoice.findUnique({
              where: { id: refundTx.invoice_id },
              select: { invoiceNumber: true },
            }),
            resolveCompanyBillingRecipient(tx, refundReq.company_id),
          ])

          if (recipient.userIds.length > 0) {
            await tx.notification.createMany({
              data: recipient.userIds.map((userId) => ({
                userId,
                companyId: refundReq.company_id,
                title: `Refund ${refundReq.reference} failed`,
                body: input.failureMessage ?? "The payment provider could not execute this refund.",
                resourceType: "refund_request",
                resourceId: refundReq.id,
                reference: refundReq.reference,
              })),
            })
          }

          await tx.outboxEvent.create({
            data: {
              eventType: BILLING_EVENT_TYPES.NOTIFY_REFUND_UPDATED,
              aggregateType: "refund_request",
              aggregateId: refundReq.id,
              payload: {
                refundId: refundReq.id,
                refundReference: refundReq.reference,
                invoiceNumber: inv?.invoiceNumber ?? refundReq.reference,
                status: "failed",
                failureMessage: input.failureMessage ?? "Provider refund execution failed.",
                customerEmail: recipient.email,
                companyName: recipient.billingName,
              },
            },
          })

          await tx.auditEvent.create({
            data: {
              companyId: refundReq.company_id,
              actorId: input.actorId,
              action: "billing.refund_failed",
              resourceType: "refund_request",
              resourceId: refundReq.id,
              requestId: input.requestId,
              metadata: {
                refundTransactionId: refundTx.id,
                failureCode: input.failureCode,
                failureMessage: input.failureMessage,
              },
            },
          })
        }

        const refreshed = await tx.refundRequest.findUniqueOrThrow({
          where: { id: refundReq.id },
          include: refundRequestInclude,
        })
        return { refund: mapRefundRequest(refreshed), duplicateWebhook: false }
      })
    } catch (error) {
      await persistFailedWebhookOutsideTx(
        error instanceof Error ? error.message : "Refund webhook transaction failed.",
      )
      throw error
    }
  }
}
