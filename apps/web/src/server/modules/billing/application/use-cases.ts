import { createHash } from "node:crypto"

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
  assertInvoiceDraftEditable,
  assertValidLossPolicyPercent,
  type ClaimType,
  type ClaimView,
  generateBillingReference,
  type InvoiceDisputeStatus,
  type InvoiceDisputeView,
  type InvoiceStatus,
  type InvoiceView,
  type LossPolicyView,
  projectClaimForActor,
  projectDisputeForActor,
  projectInvoiceForActor,
  type ReceiptView,
  type SettlementMethod,
  type SettlementView,
} from "../domain/billing"
import type { BillingListCursor, BillingRepository, InvoiceLineInput } from "./ports"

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
    const ownsOrPayer =
      findActiveMembership(assured, existing.companyId) !== null ||
      existing.activePayerCompanyIds.some((cid) => findActiveMembership(assured, cid) !== null)
    if (!ownsOrPayer) {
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
    const owns = findActiveMembership(assured, found.receipt.companyId) !== null
    const isPayer = found.activePayerCompanyIds.some(
      (cid) => findActiveMembership(assured, cid) !== null,
    )
    if (!owns && !isPayer) {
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
  options: { readonly limit?: number; readonly cursor?: string | null } = {},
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
    const res = await repo.settleClaimAtomic({
      claimId: existing.id,
      settlementReference: input.settlementReference.trim(),
      settledMinor: input.settledMinor,
      decisionReason: input.decisionReason?.trim(),
      actorId: finance.userId,
      idempotencyKey: input.idempotencyKey ?? null,
      requestHash: input.idempotencyKey
        ? hashPayload({
            action: input.action,
            claimId: existing.id,
            settlementReference: input.settlementReference.trim(),
            settledMinor: input.settledMinor,
            decisionReason: input.decisionReason?.trim() ?? null,
          })
        : null,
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
}> {
  if (!actor || actor.staffRole === "config_admin") {
    return {
      openInvoices: 0,
      outstandingByCurrency: [],
      openClaims: 0,
      openDisputes: 0,
    }
  }
  const { isStaff, companyIds } = resolveScopeCompanies(actor)
  if (companyIds.length === 0) {
    return {
      openInvoices: 0,
      outstandingByCurrency: [],
      openClaims: 0,
      openDisputes: 0,
    }
  }
  return repo.getDashboardBillingAggregatesForScope({ companyIds, isStaff })
}
