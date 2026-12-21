import { createHash, randomUUID } from "node:crypto"

import {
  type ActorSessionContext,
  assertSessionAssured,
  findActiveMembership,
  isStaffAssignedToCompany,
} from "../../identity/domain/access"
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../identity/domain/errors"
import {
  assertCheckoutAllowed,
  assertInvoiceDraftEditable,
  assertValidLossPolicyPercent,
  type ClaimStatus,
  type ClaimType,
  type ClaimView,
  generateBillingReference,
  hasCustomerBillingScopeAccess,
  type InvoiceDisputeStatus,
  type InvoiceDisputeView,
  type InvoiceStatus,
  type InvoiceView,
  type LossPolicyView,
  type PaymentAttemptInternal,
  type PaymentAttemptView,
  projectClaimForActor,
  projectDisputeForActor,
  projectInvoiceForActor,
  projectPaymentAttemptForActor,
  projectRefundRequestForActor,
  type ReceiptView,
  type RefundRequestView,
  type SettlementMethod,
  type SettlementView,
} from "../domain/billing"
import type {
  BillingListCursor,
  BillingRepository,
  InvoiceLineInput,
  PaymentGateway,
} from "./ports"

function hashPayload(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), "utf8").toString(
    "base64url",
  )
}

function decodeCursor(raw: string): BillingListCursor {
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

function parseDate(raw: string, label: string): Date {
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError(`Invalid ${label}.`)
  }
  return parsed
}

function assertFinanceAssigned(
  actor: ActorSessionContext | null,
  companyId: string,
): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "finance" || !isStaffAssignedToCompany(assured, companyId)) {
    throw new AuthorizationError(
      "Assigned finance staff permission is required for this billing action.",
    )
  }
  return assured
}

function resolveScopeCompanies(actor: ActorSessionContext | null): {
  readonly assured: ActorSessionContext
  readonly isStaff: boolean
  readonly companyIds: readonly string[]
} {
  const assured = assertSessionAssured(actor)
  const isStaff = assured.staffRole === "operations" || assured.staffRole === "finance"
  if (!isStaff && assured.staffRole !== "none") {
    throw new AuthorizationError("This staff role cannot access customer billing records.")
  }
  const companyIds = isStaff
    ? [...assured.staffAssignedCompanyIds]
    : assured.activeCompanyId
      ? [assured.activeCompanyId]
      : assured.memberships.filter((m) => m.status === "active").map((m) => m.companyId)

  return { assured, isStaff, companyIds }
}

export async function createInvoiceForFinance(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly companyId: string
    readonly shipmentId?: string | null
    readonly bookingId?: string | null
    readonly currency: string
    readonly dueDate: string
    readonly notes?: string | null
    readonly estimatedCarrierCostMinor?: number
    readonly lines: readonly InvoiceLineInput[]
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<{ readonly invoice: InvoiceView; readonly idempotentReplay: boolean }> {
  const finance = assertFinanceAssigned(actor, input.companyId)
  const dueDate = parseDate(input.dueDate, "dueDate")
  const { invoice, idempotentReplay } = await repo.createInvoiceAtomic({
    invoiceNumber: generateBillingReference("INV"),
    companyId: input.companyId,
    shipmentId: input.shipmentId ?? null,
    bookingId: input.bookingId ?? null,
    currency: input.currency,
    dueDate,
    notes: input.notes?.trim() || null,
    estimatedCarrierCostMinor: input.estimatedCarrierCostMinor,
    lines: input.lines,
    actorId: finance.userId,
    idempotencyKey: input.idempotencyKey ?? null,
    requestHash: input.idempotencyKey
      ? hashPayload({
          companyId: input.companyId,
          shipmentId: input.shipmentId ?? null,
          bookingId: input.bookingId ?? null,
          currency: input.currency,
          dueDate: input.dueDate,
          notes: input.notes?.trim() || null,
          estimatedCarrierCostMinor: input.estimatedCarrierCostMinor ?? null,
          lines: input.lines,
        })
      : null,
    requestId: input.requestId,
  })
  return { invoice: projectInvoiceForActor(invoice, finance), idempotentReplay }
}

export async function listInvoicesForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly status?: InvoiceStatus
    readonly search?: string
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly InvoiceView[]; readonly nextCursor: string | null }> {
  const scope = resolveScopeCompanies(actor)
  if (scope.companyIds.length === 0) {
    return { items: [], nextCursor: null }
  }
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  const result = await repo.listInvoicesForScope({
    companyIds: scope.companyIds,
    isStaff: scope.isStaff,
    status: options.status,
    search: options.search?.trim() || undefined,
    limit,
    cursor,
  })

  const items: InvoiceView[] = []
  for (const inv of result.items) {
    try {
      items.push(projectInvoiceForActor(inv, scope.assured))
    } catch {
      // Filtered out (e.g., draft invoices for customers)
    }
  }
  return {
    items,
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

export async function getInvoiceForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  invoiceId: string,
): Promise<InvoiceView> {
  const assured = assertSessionAssured(actor)
  const invoice = await repo.findInvoiceById(invoiceId)
  if (!invoice) {
    throw new NotFoundError("Invoice not found.")
  }
  return projectInvoiceForActor(invoice, assured)
}

export async function updateInvoiceForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  invoiceId: string,
  input: {
    readonly dueDate?: string
    readonly notes?: string | null
    readonly currency?: string
    readonly lines?: readonly InvoiceLineInput[]
    readonly addCarrierCostLines?: readonly InvoiceLineInput[]
    readonly proposeAdjustmentLine?: InvoiceLineInput
    readonly approveAdjustmentLineId?: string
    readonly customerApproveAdjustment?: boolean
    readonly requestId: string
  },
): Promise<InvoiceView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findInvoiceById(invoiceId)
  if (!existing) {
    throw new NotFoundError("Invoice not found.")
  }

  if (input.customerApproveAdjustment) {
    projectInvoiceForActor(existing, assured)
    if (assured.staffRole !== "none" || !hasCustomerBillingScopeAccess(existing, assured)) {
      throw new AuthorizationError("Only the billing customer or payer can approve adjustments.")
    }
    const updated = await repo.customerApproveAdjustmentAtomic({
      invoiceId: existing.id,
      actorId: assured.userId,
      requestId: input.requestId,
    })
    return projectInvoiceForActor(updated, assured)
  }

  const finance = assertFinanceAssigned(assured, existing.companyId)

  if (input.addCarrierCostLines) {
    const updated = await repo.addCarrierCostLinesAtomic({
      invoiceId: existing.id,
      lines: input.addCarrierCostLines,
      actorId: finance.userId,
      requestId: input.requestId,
    })
    return projectInvoiceForActor(updated, finance)
  }

  if (input.proposeAdjustmentLine) {
    const updated = await repo.proposeCustomerAdjustmentLineAtomic({
      invoiceId: existing.id,
      line: input.proposeAdjustmentLine,
      actorId: finance.userId,
      requestId: input.requestId,
    })
    return projectInvoiceForActor(updated, finance)
  }

  if (input.approveAdjustmentLineId) {
    const updated = await repo.approveAdjustmentLineAtomic({
      invoiceId: existing.id,
      lineId: input.approveAdjustmentLineId,
      actorId: finance.userId,
      requestId: input.requestId,
    })
    return projectInvoiceForActor(updated, finance)
  }

  assertInvoiceDraftEditable(existing.status)
  const updated = await repo.updateDraftInvoiceAtomic({
    invoiceId: existing.id,
    dueDate: input.dueDate ? parseDate(input.dueDate, "dueDate") : undefined,
    notes: input.notes,
    currency: input.currency,
    lines: input.lines,
    actorId: finance.userId,
    requestId: input.requestId,
  })
  return projectInvoiceForActor(updated, finance)
}

export async function issueInvoiceForFinance(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  invoiceId: string,
  requestId: string,
): Promise<InvoiceView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findInvoiceById(invoiceId)
  if (!existing) {
    throw new NotFoundError("Invoice not found.")
  }
  const finance = assertFinanceAssigned(assured, existing.companyId)
  const updated = await repo.issueInvoiceAtomic({
    invoiceId: existing.id,
    actorId: finance.userId,
    requestId,
  })
  return projectInvoiceForActor(updated, finance)
}

export async function recordSettlementForFinance(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  invoiceId: string,
  input: {
    readonly amountMinor: number
    readonly method: SettlementMethod
    readonly externalReference: string
    readonly settledAt?: string
    readonly evidenceNotes?: string | null
    readonly evidenceDocumentId?: string | null
    readonly idempotencyKey: string
    readonly requestId: string
  },
): Promise<{
  readonly invoice: InvoiceView
  readonly settlement: SettlementView
  readonly receipt: ReceiptView
  readonly idempotentReplay: boolean
}> {
  if (!input.idempotencyKey) {
    throw new ValidationError("Idempotency-Key header is required when recording settlements.")
  }
  const assured = assertSessionAssured(actor)
  const existing = await repo.findInvoiceById(invoiceId)
  if (!existing) {
    throw new NotFoundError("Invoice not found.")
  }
  const finance = assertFinanceAssigned(assured, existing.companyId)
  const settledAt = input.settledAt ? parseDate(input.settledAt, "settledAt") : new Date()

  const result = await repo.recordSettlementAtomic({
    invoiceId: existing.id,
    amountMinor: input.amountMinor,
    method: input.method,
    externalReference: input.externalReference.trim(),
    settledAt,
    evidenceNotes: input.evidenceNotes?.trim() || null,
    evidenceDocumentId: input.evidenceDocumentId ?? null,
    actorId: finance.userId,
    idempotencyKey: input.idempotencyKey,
    requestHash: hashPayload({
      invoiceId: existing.id,
      amountMinor: input.amountMinor,
      method: input.method,
      externalReference: input.externalReference.trim(),
    }),
    requestId: input.requestId,
  })

  return {
    invoice: projectInvoiceForActor(result.invoice, finance),
    settlement: result.settlement,
    receipt: result.receipt,
    idempotentReplay: result.idempotentReplay,
  }
}

export async function getReceiptForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  receiptId: string,
): Promise<ReceiptView> {
  const assured = assertSessionAssured(actor)
  const found = await repo.findReceiptById(receiptId)
  if (!found) {
    throw new NotFoundError("Receipt not found.")
  }

  if (assured.staffRole === "operations" || assured.staffRole === "finance") {
    if (!isStaffAssignedToCompany(assured, found.receipt.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
    return found.receipt
  }

  if (assured.staffRole === "none") {
    if (
      !hasCustomerBillingScopeAccess(
        {
          companyId: found.receipt.companyId,
          activePayerCompanyIds: found.activePayerCompanyIds,
        },
        assured,
      )
    ) {
      throw new AuthorizationError("You do not have access to this receipt.")
    }
    return found.receipt
  }

  throw new AuthorizationError("This staff role cannot access receipts.")
}

export async function getActiveLossPolicyForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
): Promise<LossPolicyView | null> {
  assertSessionAssured(actor)
  return repo.getActiveLossPolicy()
}

export async function createLossPolicyForStaff(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly companySharePercent: number
    readonly termsSummary: string
    readonly requestId: string
  },
): Promise<LossPolicyView> {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "finance" && assured.staffRole !== "config_admin") {
    throw new AuthorizationError(
      "Finance or configuration administrator permission is required to set the cargo-loss policy.",
    )
  }
  assertValidLossPolicyPercent(input.companySharePercent)
  return repo.createLossPolicyAtomic({
    companySharePercent: input.companySharePercent,
    termsSummary: input.termsSummary.trim(),
    actorId: assured.userId,
    requestId: input.requestId,
  })
}

export async function createClaimForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly companyId?: string
    readonly shipmentId: string
    readonly claimType: ClaimType
    readonly subject: string
    readonly description: string
    readonly claimedLossMinor: number
    readonly currency: string
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<{ readonly claim: ClaimView; readonly idempotentReplay: boolean }> {
  const assured = assertSessionAssured(actor)
  const targetCompanyId =
    input.companyId ??
    assured.activeCompanyId ??
    (assured.staffRole === "none" ? assured.memberships[0]?.companyId : undefined)

  if (!targetCompanyId) {
    throw new ValidationError("Select an active company before submitting a claim.")
  }

  if (assured.staffRole === "operations" || assured.staffRole === "finance") {
    if (!isStaffAssignedToCompany(assured, targetCompanyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
  } else if (assured.staffRole === "none") {
    if (!findActiveMembership(assured, targetCompanyId)) {
      throw new AuthorizationError("You do not belong to the target company.")
    }
  } else {
    throw new AuthorizationError("This staff role cannot submit claims.")
  }

  const { claim, idempotentReplay } = await repo.createClaimAtomic({
    companyId: targetCompanyId,
    shipmentId: input.shipmentId,
    claimType: input.claimType,
    subject: input.subject.trim(),
    description: input.description.trim(),
    claimedLossMinor: input.claimedLossMinor,
    currency: input.currency,
    actorId: assured.userId,
    idempotencyKey: input.idempotencyKey ?? null,
    requestHash: input.idempotencyKey
      ? hashPayload({
          companyId: targetCompanyId,
          shipmentId: input.shipmentId,
          claimType: input.claimType,
          subject: input.subject.trim(),
          description: input.description.trim(),
          claimedLossMinor: input.claimedLossMinor,
          currency: input.currency,
        })
      : null,
    requestId: input.requestId,
  })

  return { claim: projectClaimForActor(claim, assured), idempotentReplay }
}

export async function listClaimsForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly status?: ClaimStatus
    readonly search?: string
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly ClaimView[]; readonly nextCursor: string | null }> {
  const scope = resolveScopeCompanies(actor)
  if (scope.companyIds.length === 0) {
    return { items: [], nextCursor: null }
  }
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  const result = await repo.listClaimsForScope({
    companyIds: scope.companyIds,
    isStaff: scope.isStaff,
    status: options.status,
    search: options.search?.trim() || undefined,
    limit,
    cursor,
  })
  return {
    items: result.items.map((c) => projectClaimForActor(c, scope.assured)),
    nextCursor: result.nextCursor,
  }
}

export async function getClaimForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  claimId: string,
): Promise<ClaimView> {
  const assured = assertSessionAssured(actor)
  const claim = await repo.findClaimById(claimId)
  if (!claim) {
    throw new NotFoundError("Claim not found.")
  }
  return projectClaimForActor(claim, assured)
}

export async function addClaimMessageForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  claimId: string,
  input: { readonly body: string; readonly isInternal?: boolean; readonly requestId: string },
): Promise<ClaimView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findClaimById(claimId)
  if (!existing) {
    throw new NotFoundError("Claim not found.")
  }
  projectClaimForActor(existing, assured)

  const isStaff = assured.staffRole === "operations" || assured.staffRole === "finance"
  if (input.isInternal && !isStaff) {
    throw new AuthorizationError("Only staff can post internal claim notes.")
  }

  const updated = await repo.addClaimMessageAtomic({
    claimId: existing.id,
    body: input.body.trim(),
    isInternal: isStaff ? Boolean(input.isInternal) : false,
    actorId: assured.userId,
    requestId: input.requestId,
  })
  return projectClaimForActor(updated, assured)
}

export async function decideClaimForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  claimId: string,
  input:
    | {
        readonly action: "operational_review"
        readonly status: "under_review" | "more_info_needed"
        readonly note: string
        readonly requestId: string
      }
    | {
        readonly action: "prepare_assessment"
        readonly claimedLossMinor: number
        readonly documentedRecoveryMinor: number
        readonly assessmentReason: string
        readonly idempotencyKey?: string | null
        readonly requestId: string
      }
    | {
        readonly action: "approve" | "decline"
        readonly decisionReason: string
        readonly idempotencyKey?: string | null
        readonly requestId: string
      }
    | {
        readonly action: "settle"
        readonly settlementReference: string
        readonly settledMinor: number
        readonly decisionReason?: string
        readonly idempotencyKey?: string | null
        readonly requestId: string
      },
): Promise<{ readonly claim: ClaimView; readonly idempotentReplay: boolean }> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findClaimById(claimId)
  if (!existing) {
    throw new NotFoundError("Claim not found.")
  }

  if (input.action === "operational_review") {
    if (
      (assured.staffRole !== "operations" && assured.staffRole !== "finance") ||
      !isStaffAssignedToCompany(assured, existing.companyId)
    ) {
      throw new AuthorizationError("Assigned operations or finance staff permission is required.")
    }
    const updated = await repo.operationalReviewClaimAtomic({
      claimId: existing.id,
      status: input.status,
      note: input.note.trim(),
      actorId: assured.userId,
      requestId: input.requestId,
    })
    return { claim: projectClaimForActor(updated, assured), idempotentReplay: false }
  }

  const finance = assertFinanceAssigned(assured, existing.companyId)

  if (input.action === "prepare_assessment") {
    const res = await repo.prepareClaimAssessmentAtomic({
      claimId: existing.id,
      claimedLossMinor: input.claimedLossMinor,
      documentedRecoveryMinor: input.documentedRecoveryMinor,
      assessmentReason: input.assessmentReason.trim(),
      actorId: finance.userId,
      idempotencyKey: input.idempotencyKey ?? null,
      requestHash: input.idempotencyKey
        ? hashPayload({
            action: input.action,
            claimId: existing.id,
            claimedLossMinor: input.claimedLossMinor,
            documentedRecoveryMinor: input.documentedRecoveryMinor,
            assessmentReason: input.assessmentReason.trim(),
          })
        : null,
      requestId: input.requestId,
    })
    return {
      claim: projectClaimForActor(res.claim, finance),
      idempotentReplay: res.idempotentReplay,
    }
  }

  if (input.action === "approve" || input.action === "decline") {
    const res = await repo.decideClaimApprovalAtomic({
      claimId: existing.id,
      decision: input.action === "approve" ? "approved" : "declined",
      decisionReason: input.decisionReason.trim(),
      actorId: finance.userId,
      idempotencyKey: input.idempotencyKey ?? null,
      requestHash: input.idempotencyKey
        ? hashPayload({
            action: input.action,
            claimId: existing.id,
            decisionReason: input.decisionReason.trim(),
          })
        : null,
      requestId: input.requestId,
    })
    return {
      claim: projectClaimForActor(res.claim, finance),
      idempotentReplay: res.idempotentReplay,
    }
  }

  if (input.action === "settle") {
    if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8) {
      throw new ValidationError("Idempotency-Key header is required when settling a claim.")
    }
    if (!Number.isInteger(input.settledMinor) || input.settledMinor <= 0) {
      throw new ValidationError("Settled payout must be positive.", {
        settledMinor: ["Enter a positive settlement amount."],
      })
    }
    const res = await repo.settleClaimAtomic({
      claimId: existing.id,
      settlementReference: input.settlementReference.trim(),
      settledMinor: input.settledMinor,
      decisionReason: input.decisionReason?.trim(),
      actorId: finance.userId,
      idempotencyKey: input.idempotencyKey.trim(),
      requestHash: hashPayload({
        action: input.action,
        claimId: existing.id,
        settlementReference: input.settlementReference.trim(),
        settledMinor: input.settledMinor,
        decisionReason: input.decisionReason?.trim() ?? null,
      }),
      requestId: input.requestId,
    })
    return {
      claim: projectClaimForActor(res.claim, finance),
      idempotentReplay: res.idempotentReplay,
    }
  }

  throw new ValidationError("Unsupported claim decision action.")
}

export async function createInvoiceDisputeForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly invoiceId: string
    readonly questionedAmountMinor: number
    readonly reason: string
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<{ readonly dispute: InvoiceDisputeView; readonly idempotentReplay: boolean }> {
  const assured = assertSessionAssured(actor)
  const invoice = await repo.findInvoiceById(input.invoiceId)
  if (!invoice) {
    throw new NotFoundError("Invoice not found.")
  }
  projectInvoiceForActor(invoice, assured)

  if (input.questionedAmountMinor > invoice.totalMinor) {
    throw new ValidationError("Questioned amount cannot exceed the invoice total.", {
      questionedAmountMinor: ["Enter an amount within the invoice total."],
    })
  }
  if (invoice.status === "draft") {
    throw new ConflictError("Draft invoices cannot be disputed.", "invoice_not_issued")
  }

  const res = await repo.createInvoiceDisputeAtomic({
    invoiceId: invoice.id,
    questionedAmountMinor: input.questionedAmountMinor,
    reason: input.reason.trim(),
    actorId: assured.userId,
    idempotencyKey: input.idempotencyKey ?? null,
    requestHash: input.idempotencyKey
      ? hashPayload({
          invoiceId: invoice.id,
          questionedAmountMinor: input.questionedAmountMinor,
          reason: input.reason.trim(),
        })
      : null,
    requestId: input.requestId,
  })
  return {
    dispute: projectDisputeForActor(res.dispute, assured),
    idempotentReplay: res.idempotentReplay,
  }
}

export async function listDisputesForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  options: { readonly limit?: number; readonly cursor?: string | null } = {},
): Promise<{ readonly items: readonly InvoiceDisputeView[]; readonly nextCursor: string | null }> {
  const scope = resolveScopeCompanies(actor)
  if (scope.companyIds.length === 0) {
    return { items: [], nextCursor: null }
  }
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  const result = await repo.listDisputesForScope({
    companyIds: scope.companyIds,
    isStaff: scope.isStaff,
    limit,
    cursor,
  })
  return {
    items: result.items.map((d) => projectDisputeForActor(d, scope.assured)),
    nextCursor: result.nextCursor,
  }
}

export async function getDisputeForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  disputeId: string,
): Promise<InvoiceDisputeView> {
  const assured = assertSessionAssured(actor)
  const dispute = await repo.findDisputeById(disputeId)
  if (!dispute) {
    throw new NotFoundError("Invoice dispute not found.")
  }
  return projectDisputeForActor(dispute, assured)
}

export async function decideInvoiceDisputeForFinance(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  disputeId: string,
  input: {
    readonly status: InvoiceDisputeStatus
    readonly decisionNote: string
    readonly adjustmentMinor?: number
    readonly approveAdjustment: boolean
    readonly requestId: string
  },
): Promise<InvoiceDisputeView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findDisputeById(disputeId)
  if (!existing) {
    throw new NotFoundError("Invoice dispute not found.")
  }
  const finance = assertFinanceAssigned(assured, existing.companyId)
  const updated = await repo.decideInvoiceDisputeAtomic({
    disputeId: existing.id,
    status: input.status,
    decisionNote: input.decisionNote.trim(),
    adjustmentMinor: input.adjustmentMinor,
    approveAdjustment: input.approveAdjustment,
    actorId: finance.userId,
    requestId: input.requestId,
  })
  return projectDisputeForActor(updated, finance)
}

export async function getBillingDashboardSummaryForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
): Promise<{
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
  if (!actor || actor.staffRole === "config_admin") {
    return {
      openInvoices: 0,
      outstandingByCurrency: [],
      openClaims: 0,
      openDisputes: 0,
      pendingPayments: 0,
      openRefunds: 0,
    }
  }
  const { isStaff, companyIds } = resolveScopeCompanies(actor)
  if (companyIds.length === 0) {
    return {
      openInvoices: 0,
      outstandingByCurrency: [],
      openClaims: 0,
      openDisputes: 0,
      pendingPayments: 0,
      openRefunds: 0,
    }
  }
  return repo.getDashboardBillingAggregatesForScope({ companyIds, isStaff })
}

async function resolveInFlightCheckoutOrThrow(
  repo: BillingRepository,
  initial: PaymentAttemptInternal,
  lookup: {
    readonly invoiceId: string
    readonly actorId: string
    readonly idempotencyKey: string
    readonly requestHash: string
  },
): Promise<PaymentAttemptInternal> {
  let current = initial
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (current.checkoutUrl || current.status !== "pending") {
      return current
    }
    await new Promise((resolve) => setTimeout(resolve, 75))
    const polled = await repo.checkCheckoutIdempotency(lookup)
    if (!polled.hit) {
      break
    }
    current = polled.paymentAttempt
  }
  if (current.checkoutUrl || current.status !== "pending") {
    return current
  }
  throw new ConflictError(
    "Checkout session creation is already in progress; retry shortly.",
    "checkout_in_progress",
  )
}

export async function startInvoiceCheckoutForActor(
  repo: BillingRepository,
  gateway: PaymentGateway,
  actor: ActorSessionContext | null,
  input: {
    readonly invoiceId: string
    readonly amountMinor?: number
    readonly appUrl: string
    readonly portal?: "client" | "admin"
    readonly idempotencyKey: string | null
    readonly requestId: string
  },
): Promise<{ readonly paymentAttempt: PaymentAttemptView; readonly idempotentReplay: boolean }> {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "none") {
    throw new AuthorizationError("Only authorized customer payers can start online checkout.")
  }
  if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8) {
    throw new ValidationError("Idempotency-Key header is required when starting payment checkout.")
  }

  const canonicalPayload = {
    invoiceId: input.invoiceId,
    amountMinor: input.amountMinor ?? null,
  }
  const requestHash = hashPayload(canonicalPayload)

  const cached = await repo.checkCheckoutIdempotency({
    invoiceId: input.invoiceId,
    actorId: assured.userId,
    idempotencyKey: input.idempotencyKey.trim(),
    requestHash,
  })
  if (cached.hit) {
    const resolvedAttempt = await resolveInFlightCheckoutOrThrow(repo, cached.paymentAttempt, {
      invoiceId: input.invoiceId,
      actorId: assured.userId,
      idempotencyKey: input.idempotencyKey.trim(),
      requestHash,
    })
    return {
      paymentAttempt: projectPaymentAttemptForActor(resolvedAttempt, assured),
      idempotentReplay: true,
    }
  }

  const invoice = await repo.getInvoiceForCheckoutCheck(input.invoiceId)
  if (!invoice) {
    throw new NotFoundError("Invoice not found.")
  }

  if (!hasCustomerBillingScopeAccess(invoice, assured)) {
    throw new AuthorizationError("You are not authorized to pay this invoice.")
  }

  const netPayable = Math.max(0, invoice.totalMinor - invoice.creditedMinor)
  const netSettled = Math.max(0, invoice.settledMinor - invoice.refundedMinor)
  const remainingBalanceMinor = Math.max(0, netPayable - netSettled)

  const { checkoutAmountMinor } = assertCheckoutAllowed({
    status: invoice.status,
    remainingBalanceMinor,
    requestedAmountMinor: input.amountMinor,
  })

  const paymentAttemptId = randomUUID()
  const reference = generateBillingReference("PAY")
  const baseUrl = input.appUrl.replace(/\/+$/, "")
  const portalPrefix = input.portal === "admin" ? "admin" : "client"
  const returnUrl = `${baseUrl}/${portalPrefix}/payments/${paymentAttemptId}/pending`
  const cancelUrl = `${baseUrl}/${portalPrefix}/payments/${paymentAttemptId}/failed`

  if (gateway.providerAccountId === "unconfigured")
    throw new ConflictError(
      "Online payments are not configured.",
      "payment_provider_not_configured",
    )
  // Commit the idempotency result before making a network call.
  const created = await repo.createPaymentAttemptAtomic({
    paymentAttemptId,
    reference,
    invoiceId: invoice.id,
    companyId: invoice.companyId,
    initiatedById: assured.userId,
    provider: gateway.provider,
    providerAccountId: gateway.providerAccountId,
    currency: invoice.currency,
    amountMinor: checkoutAmountMinor,
    returnUrl,
    cancelUrl,
    idempotencyKey: input.idempotencyKey.trim(),
    requestHash,
    requestId: input.requestId,
  })

  if (created.idempotentReplay) {
    const resolvedAttempt = await resolveInFlightCheckoutOrThrow(repo, created.paymentAttempt, {
      invoiceId: input.invoiceId,
      actorId: assured.userId,
      idempotencyKey: input.idempotencyKey.trim(),
      requestHash,
    })
    return {
      paymentAttempt: projectPaymentAttemptForActor(resolvedAttempt, assured),
      idempotentReplay: true,
    }
  }
  const checkoutScopeKey = `payment_checkout:${invoice.id}:${assured.userId}:${input.idempotencyKey.trim()}`
  let session
  try {
    session = await gateway.createCheckoutSession({
      paymentAttemptId,
      reference,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      companyId: invoice.companyId,
      customerEmail: invoice.billingEmail,
      amountMinor: checkoutAmountMinor,
      currency: invoice.currency,
      returnUrl,
      cancelUrl,
      idempotencyKey: paymentAttemptId,
    })
  } catch (error) {
    await repo.finishCheckout(paymentAttemptId, null, checkoutScopeKey)
    throw error
  }
  const attempt = await repo.finishCheckout(paymentAttemptId, session)
  return {
    paymentAttempt: projectPaymentAttemptForActor(attempt, assured),
    idempotentReplay: false,
  }
}

export async function getPaymentAttemptForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  paymentAttemptId: string,
): Promise<PaymentAttemptView> {
  const assured = assertSessionAssured(actor)
  const attempt = await repo.findPaymentAttemptById(paymentAttemptId)
  if (!attempt) {
    throw new NotFoundError("Payment attempt not found.")
  }
  return projectPaymentAttemptForActor(attempt, assured)
}

export async function listPaymentAttemptsForInvoiceForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  invoiceId: string,
): Promise<readonly PaymentAttemptView[]> {
  const assured = assertSessionAssured(actor)
  await getInvoiceForActor(repo, assured, invoiceId)
  const attempts = await repo.listPaymentAttemptsForInvoice(invoiceId)
  return attempts.map((attempt) => projectPaymentAttemptForActor(attempt, assured))
}

export async function reconcilePaymentForFinance(
  repo: BillingRepository,
  resolveGateway: (provider: string, providerAccountId: string) => PaymentGateway,
  actor: ActorSessionContext | null,
  input: {
    readonly paymentAttemptId: string
    readonly requestId: string
  },
): Promise<{
  readonly paymentAttempt: PaymentAttemptView
  readonly unmatchedExceptionOpened: boolean
}> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findPaymentAttemptById(input.paymentAttemptId)
  if (!existing) {
    throw new NotFoundError("Payment attempt not found.")
  }
  const finance = assertFinanceAssigned(assured, existing.companyId)
  const gateway = resolveGateway(existing.provider, existing.providerAccountId)

  const providerState = await gateway.fetchPaymentStatus({
    paymentAttemptId: existing.id,
    providerSessionId: existing.providerSessionId,
    providerPaymentId: existing.providerPaymentId,
  })

  const applied = await repo.applyProviderPaymentEventAtomic({
    source: "reconcile",
    provider: existing.provider,
    providerAccountId: gateway.providerAccountId,
    externalEventId: `reconcile-${existing.id}-${input.requestId}`,
    eventType: `reconcile.${providerState.status}`,
    paymentAttemptId: existing.id,
    providerSessionId: existing.providerSessionId,
    providerPaymentId: providerState.providerPaymentId ?? existing.providerPaymentId,
    targetStatus: providerState.status,
    amountMinor: providerState.amountMinor,
    currency: providerState.currency,
    failureCode: providerState.failureCode,
    failureMessage: providerState.failureMessage,
    occurredAt: providerState.settledAt ?? new Date(),
    rawPayload: providerState.rawPayload,
    actorId: finance.userId,
    requestId: input.requestId,
  })

  const resolved = applied.paymentAttempt ?? (await repo.findPaymentAttemptById(existing.id))
  if (!resolved) {
    throw new NotFoundError("Payment attempt not found.")
  }

  return {
    paymentAttempt: projectPaymentAttemptForActor(resolved, finance),
    unmatchedExceptionOpened: applied.unmatchedExceptionOpened,
  }
}

async function reconcileRefund(
  repo: BillingRepository,
  resolveGateway: (provider: string, providerAccountId: string) => PaymentGateway,
  pendingTx: {
    id: string
    refundRequestId: string
    provider: string
    providerAccountId: string
    providerRefundId: string
    needsVerification?: boolean
  },
  actorId: string | null,
  requestId: string,
) {
  const gateway = resolveGateway(pendingTx.provider, pendingTx.providerAccountId)
  const statusRes = await gateway.fetchRefundStatus({
    refundTransactionId: pendingTx.id,
    providerRefundId: pendingTx.providerRefundId,
  })
  if (
    statusRes.providerRefundId !== pendingTx.providerRefundId ||
    (pendingTx.needsVerification && statusRes.linkedRefundTransactionId !== pendingTx.id) ||
    (statusRes.linkedRefundTransactionId && statusRes.linkedRefundTransactionId !== pendingTx.id)
  ) {
    throw new ConflictError(
      "The provider did not confirm this reference belongs to the original refund.",
      "refund_reference_mismatch",
    )
  }
  return repo.applyProviderRefundResultAtomic({
    source: "reconcile",
    provider: pendingTx.provider,
    providerAccountId: gateway.providerAccountId,
    externalEventId: `reconcile-rfd-${pendingTx.id}-${requestId}`,
    eventType: `refund.${statusRes.status}`,
    refundRequestId: pendingTx.refundRequestId,
    refundTransactionId: pendingTx.id,
    providerRefundId: statusRes.providerRefundId,
    targetStatus: statusRes.status,
    amountMinor: statusRes.amountMinor,
    currency: statusRes.currency,
    failureCode: statusRes.failureCode,
    failureMessage: statusRes.failureMessage,
    occurredAt: statusRes.settledAt ?? new Date(),
    rawPayload: statusRes.rawPayload,
    actorId: actorId,
    requestId: requestId,
  })
}

export async function reconcilePendingPaymentsSweep(
  repo: BillingRepository,
  resolveGateway: (provider: string, providerAccountId: string) => PaymentGateway,
  options: { readonly limit?: number } = {},
): Promise<{ readonly checked: number; readonly updated: number }> {
  const ids = await repo.listPendingPaymentAttemptIds(options.limit ?? 25)
  let updated = 0
  for (const id of ids) {
    const attempt = await repo.findPaymentAttemptById(id)
    if (!attempt) continue
    try {
      const gateway = resolveGateway(attempt.provider, attempt.providerAccountId)
      const state = await gateway.fetchPaymentStatus({
        paymentAttemptId: attempt.id,
        providerSessionId: attempt.providerSessionId,
        providerPaymentId: attempt.providerPaymentId,
      })
      const effectiveStatus =
        state.status === "pending" && attempt.expiresAt && attempt.expiresAt.getTime() <= Date.now()
          ? "expired"
          : state.status
      if (effectiveStatus !== attempt.status) {
        const res = await repo.applyProviderPaymentEventAtomic({
          source: "reconcile",
          provider: attempt.provider,
          providerAccountId: gateway.providerAccountId,
          externalEventId: `worker-reconcile-${attempt.id}-${effectiveStatus}-${Date.now()}`,
          eventType: `reconcile.${effectiveStatus}`,
          paymentAttemptId: attempt.id,
          providerSessionId: attempt.providerSessionId,
          providerPaymentId: state.providerPaymentId ?? attempt.providerPaymentId,
          targetStatus: effectiveStatus,
          amountMinor: state.amountMinor,
          currency: state.currency,
          failureCode:
            effectiveStatus === "expired" && !state.failureCode
              ? "checkout_expired"
              : state.failureCode,
          failureMessage:
            effectiveStatus === "expired" && !state.failureMessage
              ? "Checkout session expired."
              : state.failureMessage,
          occurredAt: state.settledAt ?? new Date(),
          rawPayload: state.rawPayload,
          actorId: null,
          requestId: randomUUID(),
        })
        if (res.paymentAttempt) updated += 1
      }
    } catch {
      // Transient provider errors leave pending attempts for the next sweep
    }
  }
  const refunds = await repo.listPendingRefunds(options.limit ?? 25)
  for (const refund of refunds) {
    try {
      const result = await reconcileRefund(repo, resolveGateway, refund, null, randomUUID())
      if (result.refund && result.refund.status !== "processing") updated++
    } catch {
      // A provider outage must not release the reservation or stop the rest of the batch.
    }
  }
  return { checked: ids.length + refunds.length, updated }
}

export async function handlePaymentWebhook(
  repo: BillingRepository,
  gateway: PaymentGateway,
  input: {
    readonly rawBody: string
    readonly headers: Headers
    readonly requestId: string
  },
): Promise<{
  readonly received: boolean
  readonly duplicate: boolean
  readonly unmatchedExceptionOpened?: boolean
}> {
  const event = gateway.verifyAndParseWebhook({
    rawBody: input.rawBody,
    headers: input.headers,
  })

  if (event.kind === "ignored") {
    return { received: true, duplicate: false }
  }

  if (event.kind === "refund") {
    const res = await repo.applyProviderRefundResultAtomic({
      source: "webhook",
      provider: event.provider,
      providerAccountId: gateway.providerAccountId,
      externalEventId: event.externalEventId,
      eventType: event.eventType,
      refundRequestId: event.refundRequestId,
      refundTransactionId: event.refundTransactionId,
      providerRefundId: event.providerRefundId,
      targetStatus: event.refundStatus ?? "pending",
      amountMinor: event.amountMinor,
      currency: event.currency,
      failureCode: event.failureCode,
      failureMessage: event.failureMessage,
      occurredAt: event.occurredAt,
      rawPayload: event.rawPayload,
      actorId: null,
      requestId: input.requestId,
    })
    return { received: true, duplicate: res.duplicateWebhook }
  }

  const res = await repo.applyProviderPaymentEventAtomic({
    source: "webhook",
    provider: event.provider,
    providerAccountId: gateway.providerAccountId,
    externalEventId: event.externalEventId,
    eventType: event.eventType,
    paymentAttemptId: event.paymentAttemptId,
    providerSessionId: event.providerSessionId,
    providerPaymentId: event.providerPaymentId,
    targetStatus: event.paymentStatus ?? "pending",
    amountMinor: event.amountMinor,
    currency: event.currency,
    failureCode: event.failureCode,
    failureMessage: event.failureMessage,
    occurredAt: event.occurredAt,
    rawPayload: event.rawPayload,
    actorId: null,
    requestId: input.requestId,
  })

  return {
    received: true,
    duplicate: res.duplicateWebhook,
    unmatchedExceptionOpened: res.unmatchedExceptionOpened,
  }
}

export async function createRefundRequestForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly invoiceId: string
    readonly paymentAttemptId?: string | null
    readonly requestedAmountMinor: number
    readonly offlineSettlement?: boolean
    readonly reason: string
    readonly idempotencyKey: string | null
    readonly requestId: string
  },
): Promise<{ readonly refund: RefundRequestView; readonly idempotentReplay: boolean }> {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "none") {
    throw new AuthorizationError("Customers must submit refund requests from the workspace.")
  }
  if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8) {
    throw new ValidationError("Idempotency-Key header is required when creating a refund request.")
  }

  const invoice = await getInvoiceForActor(repo, assured, input.invoiceId)
  if (input.offlineSettlement && input.paymentAttemptId)
    throw new ValidationError("Select a single payment source.")

  const normalizedKey = input.idempotencyKey.trim()
  const requestHash = hashPayload({
    invoiceId: input.invoiceId,
    paymentAttemptId: input.paymentAttemptId ?? null,
    ...(input.offlineSettlement ? { offlineSettlement: true } : {}),
    requestedAmountMinor: input.requestedAmountMinor,
    reason: input.reason.trim(),
  })

  const res = await repo.createRefundRequestAtomic({
    invoiceId: invoice.id,
    paymentAttemptId: input.paymentAttemptId ?? null,
    requestedAmountMinor: input.requestedAmountMinor,
    offlineSettlement: input.offlineSettlement,
    reason: input.reason.trim(),
    actorId: assured.userId,
    idempotencyKey: normalizedKey,
    requestHash,
    requestId: input.requestId,
  })

  return {
    refund: projectRefundRequestForActor(res.refund, assured),
    idempotentReplay: res.idempotentReplay,
  }
}

export async function listRefundSourcesForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  invoiceId?: string,
) {
  const items = invoiceId
    ? [await getInvoiceForActor(repo, actor, invoiceId)]
    : (await listInvoicesForActor(repo, actor, { limit: 100 })).items
  if (items.length === 0) return []

  const invoiceIds = items.map((inv) => inv.id)
  const [captures, reservedRefunds] = await Promise.all([
    repo.listCapturedPayments(invoiceIds),
    repo.listReservedRefundAmounts(invoiceIds),
  ])

  const reservedByTarget = new Map<string, number>()
  for (const r of reservedRefunds) {
    const key = `${r.invoiceId}:${r.paymentAttemptId ?? "offline"}`
    reservedByTarget.set(key, (reservedByTarget.get(key) ?? 0) + r.approvedAmountMinor)
  }

  return items.flatMap((inv) => {
    const sources: {
      id: string
      invoiceNumber: string
      currency: string
      paymentAttemptId: string | null
      paymentReference: string
      refundableBalanceMinor: number
    }[] = []
    const invoice = { id: inv.id, invoiceNumber: inv.invoiceNumber, currency: inv.currency }
    let offline = Math.max(0, inv.settledMinor - inv.refundedMinor)
    for (const capture of captures) {
      if (capture.invoiceId !== inv.id) continue
      const captureNetSettled = Math.max(0, capture.amountMinor - capture.refundedMinor)
      if (capture.settlementId) {
        offline -= captureNetSettled
      } else if (capture.failureCode !== "unmatched_settlement") {
        continue
      }
      const reservedForCapture = reservedByTarget.get(`${inv.id}:${capture.id}`) ?? 0
      const availableBalance = Math.max(0, captureNetSettled - reservedForCapture)
      if (availableBalance > 0) {
        sources.push({
          ...invoice,
          paymentAttemptId: capture.id,
          paymentReference: capture.reference,
          refundableBalanceMinor: availableBalance,
        })
      }
    }
    const reservedOffline = reservedByTarget.get(`${inv.id}:offline`) ?? 0
    const availableOffline = Math.max(0, offline - reservedOffline)
    if (availableOffline > 0) {
      sources.push({
        ...invoice,
        paymentAttemptId: null,
        paymentReference: "Offline settlement",
        refundableBalanceMinor: availableOffline,
      })
    }
    return sources
  })
}

export async function listRefundsForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly invoiceId?: string
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly RefundRequestView[]; readonly nextCursor: string | null }> {
  const scope = resolveScopeCompanies(actor)
  if (scope.companyIds.length === 0) {
    return { items: [], nextCursor: null }
  }
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  const result = await repo.listRefundsForScope({
    companyIds: scope.companyIds,
    isStaff: scope.isStaff,
    invoiceId: options.invoiceId,
    limit,
    cursor,
  })
  return {
    items: result.items.map((r) => projectRefundRequestForActor(r, scope.assured)),
    nextCursor: result.nextCursor,
  }
}

export async function getRefundForActor(
  repo: BillingRepository,
  actor: ActorSessionContext | null,
  refundId: string,
): Promise<RefundRequestView> {
  const assured = assertSessionAssured(actor)
  const refund = await repo.findRefundById(refundId)
  if (!refund) {
    throw new NotFoundError("Refund request not found.")
  }
  return projectRefundRequestForActor(refund, assured)
}

export async function decideRefundForFinance(
  repo: BillingRepository,
  resolveGateway: (provider: string, providerAccountId: string) => PaymentGateway,
  actor: ActorSessionContext | null,
  refundId: string,
  input:
    | {
        readonly action: "prepare"
        readonly approvedAmountMinor: number
        readonly decisionNote: string
        readonly requestId: string
      }
    | {
        readonly action: "approve"
        readonly decisionNote: string
        readonly expectedApprovedAmountMinor?: number
        readonly idempotencyKey: string | null
        readonly requestId: string
      }
    | {
        readonly action: "decline"
        readonly decisionNote: string
        readonly requestId: string
      }
    | {
        readonly action: "reconcile"
        readonly providerRefundId?: string
        readonly decisionNote?: string
        readonly requestId: string
      },
): Promise<{ readonly refund: RefundRequestView; readonly idempotentReplay: boolean }> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findRefundById(refundId)
  if (!existing) {
    throw new NotFoundError("Refund request not found.")
  }
  const finance = assertFinanceAssigned(assured, existing.companyId)

  if (input.action === "prepare") {
    const prepared = await repo.prepareRefundAtomic({
      refundId: existing.id,
      approvedAmountMinor: input.approvedAmountMinor,
      decisionNote: input.decisionNote.trim(),
      actorId: finance.userId,
      requestId: input.requestId,
    })
    return { refund: projectRefundRequestForActor(prepared, finance), idempotentReplay: false }
  }

  if (input.action === "decline") {
    const declined = await repo.declineRefundAtomic({
      refundId: existing.id,
      decisionNote: input.decisionNote.trim(),
      actorId: finance.userId,
      requestId: input.requestId,
    })
    return { refund: projectRefundRequestForActor(declined, finance), idempotentReplay: false }
  }

  if (input.action === "reconcile") {
    const pendingTx = existing.transactions.find((t) => t.status === "pending")
    if (!pendingTx)
      return { refund: projectRefundRequestForActor(existing, finance), idempotentReplay: false }
    const providerRefundId = pendingTx.providerRefundId ?? input.providerRefundId
    if (!providerRefundId)
      throw new ConflictError(
        "Awaiting a verified provider refund reference. Funds remain reserved.",
        "refund_outcome_unknown",
      )
    const applied = await reconcileRefund(
      repo,
      resolveGateway,
      {
        ...pendingTx,
        refundRequestId: existing.id,
        providerRefundId,
        needsVerification: !pendingTx.providerRefundId,
      },
      finance.userId,
      input.requestId,
    )
    return {
      refund: projectRefundRequestForActor(applied.refund ?? existing, finance),
      idempotentReplay: false,
    }
  }

  // Two-person approval + reservation + provider execution
  if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8) {
    throw new ValidationError("Idempotency-Key header is required when approving a refund.")
  }
  const requestHash = hashPayload({
    refundId: existing.id,
    action: "approve",
    decisionNote: input.decisionNote.trim(),
    expectedApprovedAmountMinor: input.expectedApprovedAmountMinor ?? null,
  })

  // Fail before reserving if the original merchant credentials are unavailable.
  if (existing.status === "under_review" && existing.paymentAttemptId) {
    const original = await repo.findPaymentAttemptById(existing.paymentAttemptId)
    if (!original) throw new NotFoundError("Original payment not found.")
    resolveGateway(original.provider, original.providerAccountId)
  }
  const reservation = await repo.reserveApprovedRefundForExecutionAtomic({
    refundId: existing.id,
    expectedApprovedAmountMinor: input.expectedApprovedAmountMinor,
    decisionNote: input.decisionNote.trim(),
    fallbackProviderAccountId: "manual-finance-refund",
    actorId: finance.userId,
    idempotencyKey: input.idempotencyKey,
    requestHash,
    requestId: input.requestId,
  })

  if (reservation.idempotentReplay || !reservation.transactionId) {
    return {
      refund: projectRefundRequestForActor(reservation.refund, finance),
      idempotentReplay: reservation.idempotentReplay,
    }
  }

  if (!reservation.paymentAttemptId) {
    const manualApplied = await repo.applyProviderRefundResultAtomic({
      source: "execution",
      provider: "manual",
      providerAccountId: "manual-finance-refund",
      externalEventId: `manual-rfd-${reservation.transactionId}-succeeded`,
      eventType: "refund.succeeded",
      refundRequestId: reservation.refund.id,
      refundTransactionId: reservation.transactionId,
      providerRefundId: `manual-${reservation.transactionId}`,
      targetStatus: "succeeded",
      amountMinor: reservation.approvedAmountMinor,
      currency: reservation.currency,
      failureCode: null,
      failureMessage: null,
      occurredAt: new Date(),
      rawPayload: { mode: "manual_finance_refund" },
      actorId: finance.userId,
      requestId: input.requestId,
    })
    return {
      refund: projectRefundRequestForActor(manualApplied.refund ?? reservation.refund, finance),
      idempotentReplay: false,
    }
  }

  if (!reservation.provider || !reservation.providerPaymentId || !reservation.providerAccountId)
    throw new ConflictError("Payment provider reference is missing.", "payment_reference_missing")
  const gateway = resolveGateway(reservation.provider, reservation.providerAccountId)
  let providerRefund

  try {
    providerRefund = await gateway.createRefund({
      refundRequestId: reservation.refund.id,
      refundTransactionId: reservation.transactionId,
      paymentAttemptId: reservation.paymentAttemptId,
      providerPaymentId: reservation.providerPaymentId,
      amountMinor: reservation.approvedAmountMinor,
      currency: reservation.currency,
      reason: reservation.refund.reason,
      idempotencyKey: reservation.transactionId,
    })
  } catch {
    const message = "Provider outcome unknown. Funds remain reserved pending confirmation."
    const pending = await repo.applyProviderRefundResultAtomic({
      source: "execution",
      provider: reservation.provider,
      providerAccountId: gateway.providerAccountId,
      externalEventId: `exec-rfd-${reservation.transactionId}-unknown`,
      eventType: "refund.pending",
      refundRequestId: reservation.refund.id,
      refundTransactionId: reservation.transactionId,
      providerRefundId: null,
      targetStatus: "pending",
      amountMinor: reservation.approvedAmountMinor,
      currency: reservation.currency,
      failureCode: "refund_outcome_unknown",
      failureMessage: message,
      occurredAt: new Date(),
      rawPayload: { error: message },
      actorId: finance.userId,
      requestId: input.requestId,
    })

    return {
      refund: projectRefundRequestForActor(pending.refund ?? reservation.refund, finance),
      idempotentReplay: false,
    }
  }
  const applied = await repo.applyProviderRefundResultAtomic({
    source: "execution",
    provider: reservation.provider,
    providerAccountId: gateway.providerAccountId,
    externalEventId: `exec-rfd-${reservation.transactionId}-${providerRefund.status}`,
    eventType: `refund.${providerRefund.status}`,
    refundRequestId: reservation.refund.id,
    refundTransactionId: reservation.transactionId,
    providerRefundId: providerRefund.providerRefundId,
    targetStatus: providerRefund.status,
    amountMinor: providerRefund.amountMinor,
    currency: providerRefund.currency,
    failureCode: providerRefund.failureCode,
    failureMessage: providerRefund.failureMessage,
    occurredAt: providerRefund.settledAt ?? new Date(),
    rawPayload: providerRefund.rawPayload,
    actorId: finance.userId,
    requestId: input.requestId,
  })

  return {
    refund: projectRefundRequestForActor(applied.refund ?? reservation.refund, finance),
    idempotentReplay: false,
  }
}
