import { randomBytes } from "node:crypto"

import {
  type ActorSessionContext,
  assertSessionAssured,
  findActiveMembership,
  isStaffAssignedToCompany,
} from "../../identity/domain/access"
import { AuthorizationError, ConflictError, ValidationError } from "../../identity/domain/errors"

export type InvoiceStatus = "draft" | "issued" | "partially_paid" | "paid" | "void"
export type InvoiceLineKind = "customer_charge" | "carrier_cost" | "surcharge" | "credit"
export type SettlementMethod =
  "bank_transfer" | "wire" | "cheque" | "manual_verified" | "card" | "online_checkout"
export type PaymentProviderName = "stripe" | "paystack" | "flutterwave" | "sandbox"
export type PaymentAttemptStatus =
  "pending" | "processing" | "succeeded" | "failed" | "expired" | "cancelled"
export type RefundRequestStatus =
  | "requested"
  | "under_review"
  | "pending_approval"
  | "approved"
  | "processing"
  | "succeeded"
  | "failed"
  | "declined"
export type RefundTransactionStatus = "pending" | "succeeded" | "failed"
export type ClaimType =
  "delivery_delay" | "damaged_cargo" | "missing_cargo" | "billing_concern" | "other"
export type ClaimStatus =
  | "open"
  | "under_review"
  | "more_info_needed"
  | "assessment_pending_approval"
  | "approved"
  | "declined"
  | "settled"
export type ClaimIntakeEligibility = "eligible" | "ineligible_origin_intake" | "manual_review"
export type InvoiceDisputeStatus =
  "open" | "under_review" | "more_info_needed" | "resolved_adjusted" | "resolved_upheld"

export const BILLING_EVENT_TYPES = {
  NOTIFY_INVOICE_ISSUED: "billing.notify_invoice_issued",
  NOTIFY_SETTLEMENT_RECORDED: "billing.notify_settlement_recorded",
  NOTIFY_CLAIM_UPDATED: "billing.notify_claim_updated",
  NOTIFY_DISPUTE_DECIDED: "billing.notify_dispute_decided",
  NOTIFY_PAYMENT_SUCCEEDED: "payments.notify_payment_succeeded",
  NOTIFY_PAYMENT_FAILED: "payments.notify_payment_failed",
  NOTIFY_REFUND_UPDATED: "payments.notify_refund_updated",
} as const

export interface InvoiceLineInternal {
  readonly id: string
  readonly invoiceId: string
  readonly sortOrder: number
  readonly kind: InvoiceLineKind
  readonly description: string
  readonly quantity: number
  readonly unitAmountMinor: number
  readonly amountMinor: number
  readonly isCustomerVisible: boolean
  readonly evidenceNote: string | null
  readonly evidenceDocumentId: string | null
  readonly preparedById: string | null
  readonly approvedById: string | null
  readonly approvedAt: Date | null
  readonly createdAt: Date
}

export interface InvoiceLineView {
  readonly id: string
  readonly sortOrder: number
  readonly kind: InvoiceLineKind
  readonly description: string
  readonly quantity: number
  readonly unitAmountMinor: number
  readonly amountMinor: number
  readonly evidenceNote: string | null
  readonly evidenceDocumentId: string | null
  readonly approvedAt: Date | null
  readonly isApproved: boolean
  readonly isCustomerApproved?: boolean
}

export interface SettlementView {
  readonly id: string
  readonly reference: string
  readonly invoiceId: string
  readonly companyId: string
  readonly amountMinor: number
  readonly currency: string
  readonly method: SettlementMethod
  readonly externalReference: string
  readonly evidenceNotes: string | null
  readonly evidenceDocumentId: string | null
  readonly receiptId: string | null
  readonly receiptReference: string | null
  readonly settledAt: Date
  readonly createdAt: Date
}

export interface ReceiptView {
  readonly id: string
  readonly reference: string
  readonly settlementId: string
  readonly invoiceId: string
  readonly companyId: string
  readonly invoiceNumberSnapshot: string
  readonly billingNameSnapshot: string
  readonly currency: string
  readonly amountMinor: number
  readonly invoiceTotalMinorSnapshot: number
  readonly remainingBalanceMinorSnapshot: number
  readonly methodSnapshot: SettlementMethod
  readonly externalReferenceSnapshot: string
  readonly issuedAt: Date
  readonly createdAt: Date
}

export interface InvoiceInternal {
  readonly id: string
  readonly issuingEntity: string
  readonly invoiceNumber: string
  readonly companyId: string
  readonly companyName: string | null
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly bookingId: string | null
  readonly currency: string
  readonly status: InvoiceStatus
  readonly totalMinor: number
  readonly settledMinor: number
  readonly creditedMinor: number
  readonly refundedMinor?: number
  readonly estimatedCarrierCostMinor: number
  readonly actualCarrierCostMinor: number
  readonly dueDate: Date
  readonly notes: string | null
  readonly billingSnapshot: Record<string, unknown> | null
  readonly customerApprovalRequired: boolean
  readonly customerApprovedAt: Date | null
  readonly issuedAt: Date | null
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly activePayerCompanyIds: readonly string[]
  readonly lines: readonly InvoiceLineInternal[]
  readonly settlements: readonly SettlementView[]
}

export interface InvoiceView {
  readonly id: string
  readonly issuingEntity: string
  readonly invoiceNumber: string
  readonly companyId: string
  readonly companyName: string | null
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly bookingId: string | null
  readonly currency: string
  readonly status: InvoiceStatus
  readonly totalMinor: number
  readonly settledMinor: number
  readonly creditedMinor: number
  readonly refundedMinor: number
  readonly netSettledMinor: number
  readonly remainingBalanceMinor: number
  readonly refundableBalanceMinor: number
  readonly estimatedCarrierCostMinor?: number
  readonly actualCarrierCostMinor?: number
  readonly marginMinor?: number
  readonly dueDate: Date
  readonly notes: string | null
  readonly billingSnapshot: Record<string, unknown> | null
  readonly customerApprovalRequired: boolean
  readonly customerApprovedAt: Date | null
  readonly issuedAt: Date | null
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly lines: readonly InvoiceLineView[]
  readonly settlements: readonly SettlementView[]
}

export interface LossPolicyView {
  readonly id: string
  readonly version: number
  readonly companySharePercent: number
  readonly termsSummary: string
  readonly active: boolean
  readonly effectiveFrom: Date
  readonly approvedAt: Date | null
}

export interface ClaimMessageInternal {
  readonly id: string
  readonly claimId: string
  readonly authorId: string
  readonly authorName: string | null
  readonly isInternal: boolean
  readonly body: string
  readonly createdAt: Date
}

export interface ClaimMessageView {
  readonly id: string
  readonly authorName: string | null
  readonly isInternal: boolean
  readonly body: string
  readonly createdAt: Date
}

export interface ClaimInternal {
  readonly id: string
  readonly reference: string
  readonly companyId: string
  readonly companyName: string | null
  readonly shipmentId: string
  readonly shipmentReference: string | null
  readonly claimType: ClaimType
  readonly subject: string
  readonly description: string
  readonly status: ClaimStatus
  readonly intakeEligibility: ClaimIntakeEligibility
  readonly currency: string
  readonly claimedLossMinor: number
  readonly documentedRecoveryMinor: number
  readonly eligibleNetLossMinor: number
  readonly policyVersionId: string | null
  readonly policyPercentage: number | null
  readonly calculatedCompanyShareMinor: number | null
  readonly assessmentReason: string | null
  readonly assessedById: string | null
  readonly assessedAt: Date | null
  readonly decisionReason: string | null
  readonly approvedById: string | null
  readonly approvedAt: Date | null
  readonly settledMinor: number | null
  readonly settledAt: Date | null
  readonly settlementReference: string | null
  readonly shipmentPartyCompanyIds: readonly string[]
  readonly messages: readonly ClaimMessageInternal[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface ClaimView {
  readonly id: string
  readonly reference: string
  readonly companyId: string
  readonly companyName: string | null
  readonly shipmentId: string
  readonly shipmentReference: string | null
  readonly claimType: ClaimType
  readonly subject: string
  readonly description: string
  readonly status: ClaimStatus
  readonly intakeEligibility: ClaimIntakeEligibility
  readonly currency: string
  readonly claimedLossMinor: number
  readonly documentedRecoveryMinor: number
  readonly eligibleNetLossMinor: number
  readonly policyVersionId: string | null
  readonly policyPercentage: number | null
  readonly calculatedCompanyShareMinor: number | null
  readonly assessmentReason: string | null
  readonly assessedById?: string | null
  readonly assessedAt: Date | null
  readonly decisionReason: string | null
  readonly approvedById?: string | null
  readonly approvedAt: Date | null
  readonly settledMinor: number | null
  readonly settledAt: Date | null
  readonly settlementReference: string | null
  readonly messages: readonly ClaimMessageView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface InvoiceDisputeInternal {
  readonly id: string
  readonly reference: string
  readonly invoiceId: string
  readonly invoiceNumber: string | null
  readonly companyId: string
  readonly companyName: string | null
  readonly questionedAmountMinor: number
  readonly currency: string
  readonly reason: string
  readonly status: InvoiceDisputeStatus
  readonly decisionNote: string | null
  readonly adjustmentMinor: number
  readonly preparedById: string | null
  readonly approvedById: string | null
  readonly decidedAt: Date | null
  readonly activePayerCompanyIds: readonly string[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface InvoiceDisputeView {
  readonly id: string
  readonly reference: string
  readonly invoiceId: string
  readonly invoiceNumber: string | null
  readonly companyId: string
  readonly companyName: string | null
  readonly questionedAmountMinor: number
  readonly currency: string
  readonly reason: string
  readonly status: InvoiceDisputeStatus
  readonly decisionNote: string | null
  readonly adjustmentMinor: number
  readonly decidedAt: Date | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export function generateBillingReference(
  prefix: "INV" | "STL" | "RCT" | "CLM" | "DSP" | "PAY" | "RFD" | "RFX",
): string {
  return `${prefix}-${randomBytes(4).toString("hex").toUpperCase()}`
}

export function isSurchargeCustomerApproved(
  line: {
    readonly kind: InvoiceLineKind
    readonly approvedAt?: Date | null
  },
  customerApprovalContext?: {
    readonly customerApprovalRequired: boolean
    readonly customerApprovedAt: Date | null
  },
): boolean {
  if (line.kind !== "surcharge" || !customerApprovalContext?.customerApprovalRequired) {
    return true
  }
  if (!line.approvedAt || !customerApprovalContext.customerApprovedAt) {
    return false
  }
  return line.approvedAt.getTime() <= customerApprovalContext.customerApprovedAt.getTime()
}

export function computeInvoiceAmounts(input: {
  readonly lines: readonly {
    readonly kind: InvoiceLineKind
    readonly quantity: number
    readonly unitAmountMinor: number
    readonly isApproved: boolean
    readonly approvedAt?: Date | null
  }[]
  readonly settledMinor: number
  readonly refundedMinor?: number
  readonly customerApprovalContext?: {
    readonly customerApprovalRequired: boolean
    readonly customerApprovedAt: Date | null
  }
}): {
  readonly totalMinor: number
  readonly creditedMinor: number
  readonly netSettledMinor: number
  readonly actualCarrierCostMinor: number
  readonly remainingBalanceMinor: number
} {
  let customerGrossMinor = 0
  let creditedMinor = 0
  let actualCarrierCostMinor = 0

  for (const line of input.lines) {
    const lineAmount = line.quantity * line.unitAmountMinor
    if (line.kind === "carrier_cost") {
      actualCarrierCostMinor += lineAmount
      continue
    }
    if (!line.isApproved) {
      continue
    }
    if (!isSurchargeCustomerApproved(line, input.customerApprovalContext)) {
      continue
    }
    if (line.kind === "credit") {
      creditedMinor += lineAmount
    } else {
      customerGrossMinor += lineAmount
    }
  }

  const totalMinor = Math.max(0, customerGrossMinor)
  const netCustomerPayable = Math.max(0, totalMinor - creditedMinor)
  const netSettledMinor = Math.max(0, input.settledMinor - (input.refundedMinor ?? 0))
  const remainingBalanceMinor = Math.max(0, netCustomerPayable - netSettledMinor)

  return {
    totalMinor,
    creditedMinor,
    netSettledMinor,
    actualCarrierCostMinor,
    remainingBalanceMinor,
  }
}

export function resolveInvoiceStatusAfterBalanceChange(input: {
  readonly currentStatus: InvoiceStatus
  readonly totalMinor: number
  readonly creditedMinor: number
  readonly settledMinor: number
  readonly refundedMinor: number
}): {
  readonly nextStatus: InvoiceStatus
  readonly remainingBalanceMinor: number
  readonly netSettledMinor: number
} {
  const netPayable = Math.max(0, input.totalMinor - input.creditedMinor)
  const netSettledMinor = Math.max(0, input.settledMinor - input.refundedMinor)
  const remainingBalanceMinor = Math.max(0, netPayable - netSettledMinor)

  if (input.currentStatus === "draft" || input.currentStatus === "void") {
    return { nextStatus: input.currentStatus, remainingBalanceMinor, netSettledMinor }
  }

  const nextStatus: InvoiceStatus =
    remainingBalanceMinor === 0 ? "paid" : netSettledMinor > 0 ? "partially_paid" : "issued"
  return { nextStatus, remainingBalanceMinor, netSettledMinor }
}

export function assertInvoiceDraftEditable(status: InvoiceStatus): void {
  if (status !== "draft") {
    throw new ConflictError(
      "Issued invoices are immutable; add a carrier bill line or separately approved adjustment.",
      "invoice_issued_immutable",
    )
  }
}

export function assertInvoiceIssuable(input: {
  readonly status: InvoiceStatus
  readonly totalMinor: number
  readonly hasCustomerLines: boolean
}): void {
  if (input.status !== "draft") {
    throw new ConflictError("Only draft invoices can be issued.", "invoice_not_draft")
  }
  if (!input.hasCustomerLines || input.totalMinor <= 0) {
    throw new ValidationError("Invoice must have at least one positive customer charge line.", {
      lines: ["Add a positive customer charge before issuing."],
    })
  }
}

export function assertSettlementAllowed(input: {
  readonly status: InvoiceStatus
  readonly remainingBalanceMinor: number
  readonly amountMinor: number
}): { readonly nextStatus: InvoiceStatus; readonly nextRemainingMinor: number } {
  if (input.status === "draft" || input.status === "void") {
    throw new ConflictError(
      `Cannot record a settlement for a ${input.status} invoice.`,
      "invoice_not_payable",
    )
  }
  if (input.status === "paid" || input.remainingBalanceMinor <= 0) {
    throw new ConflictError("Invoice is already fully settled.", "invoice_already_paid")
  }
  if (input.amountMinor <= 0) {
    throw new ValidationError("Settlement amount must be positive.", {
      amountMinor: ["Enter a positive amount."],
    })
  }
  if (input.amountMinor > input.remainingBalanceMinor) {
    throw new ConflictError(
      `Settlement (${input.amountMinor}) exceeds remaining balance (${input.remainingBalanceMinor}).`,
      "settlement_exceeds_balance",
    )
  }

  const nextRemainingMinor = input.remainingBalanceMinor - input.amountMinor
  const nextStatus: InvoiceStatus = nextRemainingMinor === 0 ? "paid" : "partially_paid"
  return { nextStatus, nextRemainingMinor }
}

export function evaluateClaimIntakeEligibility(
  outcomes: readonly ("accepted_at_intake" | "rejected_at_intake")[],
  options?: { readonly uninspectedSubmittedCount?: number },
): ClaimIntakeEligibility {
  if (outcomes.includes("rejected_at_intake")) {
    return "ineligible_origin_intake"
  }
  if (outcomes.length === 0 || (options?.uninspectedSubmittedCount ?? 0) > 0) {
    return "manual_review"
  }
  return "eligible"
}

export function claimAcceptanceDate(
  inspections: readonly {
    readonly cargoInvoiceId: string
    readonly outcome: "accepted_at_intake" | "rejected_at_intake"
    readonly inspectedAt: Date
  }[],
  replacementInvoiceId: string | null,
): Date | null {
  // A later declaration cannot reset the policy for an already accepted load.
  let acceptedAt: Date | null = null
  for (const inspection of inspections) {
    if (inspection.outcome !== "accepted_at_intake") continue
    if (replacementInvoiceId && inspection.cargoInvoiceId !== replacementInvoiceId) continue
    if (!acceptedAt || inspection.inspectedAt < acceptedAt) acceptedAt = inspection.inspectedAt
  }
  return acceptedAt
}

export function assertValidLossPolicyPercent(percent: number): void {
  if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) {
    throw new ValidationError(
      "Cargo-loss share percentage must be strictly between 0 and 100 percent.",
      {
        companySharePercent: ["Percentage must be > 0 and < 100."],
      },
    )
  }
}

export function calculateClaimLossShare(input: {
  readonly claimType?: ClaimType
  readonly intakeEligibility: ClaimIntakeEligibility
  readonly claimedLossMinor: number
  readonly documentedRecoveryMinor: number
  readonly policyPercent: number | null
}): {
  readonly eligibleNetLossMinor: number
  readonly calculatedCompanyShareMinor: number
} {
  if (
    input.claimType &&
    input.claimType !== "damaged_cargo" &&
    input.claimType !== "missing_cargo"
  ) {
    throw new ConflictError(
      "Cargo loss-sharing policy calculations apply only to damaged_cargo or missing_cargo claims.",
      "claim_type_not_cargo_loss",
    )
  }
  if (input.intakeEligibility === "ineligible_origin_intake") {
    throw new ConflictError(
      "Shipment had an incomplete or damaged origin intake and is ineligible under the cargo-loss sharing policy.",
      "claim_ineligible_origin_intake",
    )
  }
  if (input.intakeEligibility === "manual_review") {
    throw new ConflictError(
      "Missing or disputed origin intake evidence requires manual operational resolution before loss-share calculation.",
      "claim_requires_manual_review",
    )
  }
  if (input.policyPercent === null) {
    throw new ConflictError(
      "An active cargo-loss sharing policy rate between 0 and 100% must be configured before claim calculation.",
      "loss_policy_unconfigured",
    )
  }
  assertValidLossPolicyPercent(input.policyPercent)

  if (input.claimedLossMinor < 0 || input.documentedRecoveryMinor < 0) {
    throw new ValidationError("Loss and recovery amounts cannot be negative.")
  }

  const eligibleNetLossMinor = Math.max(0, input.claimedLossMinor - input.documentedRecoveryMinor)
  const calculatedCompanyShareMinor = Math.round((eligibleNetLossMinor * input.policyPercent) / 100)
  return { eligibleNetLossMinor, calculatedCompanyShareMinor }
}

export function assertDistinctFinanceApprover(input: {
  readonly preparedById: string | null
  readonly approverId: string
  readonly actionLabel: string
}): void {
  if (input.preparedById && input.preparedById === input.approverId) {
    throw new ConflictError(
      `Self-approval is blocked: a different authorized finance lead must approve this ${input.actionLabel}.`,
      "self_approval_forbidden",
    )
  }
}

export function assertCustomerCanAccessInvoice(
  invoice: InvoiceInternal,
  actor: ActorSessionContext,
): void {
  if (invoice.status === "draft") {
    throw new AuthorizationError("Draft invoices are not accessible to customers.")
  }
  const ownsCompany = findActiveMembership(actor, invoice.companyId) !== null
  const isPayer = invoice.activePayerCompanyIds.some(
    (cid) => findActiveMembership(actor, cid) !== null,
  )
  if (!ownsCompany && !isPayer) {
    throw new AuthorizationError("You do not have access to this invoice.")
  }
}

export function projectInvoiceForActor(
  invoice: InvoiceInternal,
  actor: ActorSessionContext | null,
): InvoiceView {
  const assured = assertSessionAssured(actor)
  const isStaff = assured.staffRole === "operations" || assured.staffRole === "finance"
  const isFinance = assured.staffRole === "finance"

  if (isStaff) {
    if (!isStaffAssignedToCompany(assured, invoice.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
  } else if (assured.staffRole === "none") {
    assertCustomerCanAccessInvoice(invoice, assured)
  } else {
    throw new AuthorizationError("This staff role cannot access invoices.")
  }

  const refundedMinor = invoice.refundedMinor ?? 0
  const netPayable = Math.max(0, invoice.totalMinor - invoice.creditedMinor)
  const netSettledMinor = Math.max(0, invoice.settledMinor - refundedMinor)
  const remainingBalanceMinor = Math.max(0, netPayable - netSettledMinor)
  const marginMinor = netPayable - invoice.actualCarrierCostMinor

  return {
    id: invoice.id,
    issuingEntity: invoice.issuingEntity,
    invoiceNumber: invoice.invoiceNumber,
    companyId: invoice.companyId,
    companyName: invoice.companyName,
    shipmentId: invoice.shipmentId,
    shipmentReference: invoice.shipmentReference,
    bookingId: invoice.bookingId,
    currency: invoice.currency,
    status: invoice.status,
    totalMinor: invoice.totalMinor,
    settledMinor: invoice.settledMinor,
    creditedMinor: invoice.creditedMinor,
    refundedMinor,
    netSettledMinor,
    remainingBalanceMinor,
    refundableBalanceMinor: netSettledMinor,
    ...(isFinance
      ? {
          estimatedCarrierCostMinor: invoice.estimatedCarrierCostMinor,
          actualCarrierCostMinor: invoice.actualCarrierCostMinor,
          marginMinor,
        }
      : {}),
    dueDate: invoice.dueDate,
    notes: invoice.notes,
    billingSnapshot: invoice.billingSnapshot,
    customerApprovalRequired: invoice.customerApprovalRequired,
    customerApprovedAt: invoice.customerApprovedAt,
    issuedAt: invoice.issuedAt,
    createdAt: invoice.createdAt,
    updatedAt: invoice.updatedAt,
    lines: invoice.lines
      .filter((line) => isFinance || (line.kind !== "carrier_cost" && line.isCustomerVisible))
      .map((line) => ({
        id: line.id,
        sortOrder: line.sortOrder,
        kind: line.kind,
        description: line.description,
        quantity: line.quantity,
        unitAmountMinor: line.unitAmountMinor,
        amountMinor: line.amountMinor,
        evidenceNote: line.evidenceNote,
        evidenceDocumentId: line.evidenceDocumentId,
        approvedAt: line.approvedAt,
        isApproved: line.kind === "customer_charge" || line.approvedAt !== null,
        isCustomerApproved: isSurchargeCustomerApproved(
          { kind: line.kind, approvedAt: line.approvedAt },
          {
            customerApprovalRequired: invoice.customerApprovalRequired,
            customerApprovedAt: invoice.customerApprovedAt,
          },
        ),
      })),
    settlements: invoice.settlements,
  }
}

export function projectClaimForActor(
  claim: ClaimInternal,
  actor: ActorSessionContext | null,
): ClaimView {
  const assured = assertSessionAssured(actor)
  const isStaff = assured.staffRole === "operations" || assured.staffRole === "finance"

  if (isStaff) {
    if (!isStaffAssignedToCompany(assured, claim.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
  } else if (assured.staffRole === "none") {
    const ownsCompany = findActiveMembership(assured, claim.companyId) !== null
    const isParty = claim.shipmentPartyCompanyIds.some(
      (cid) => findActiveMembership(assured, cid) !== null,
    )
    if (!ownsCompany && !isParty) {
      throw new AuthorizationError("You do not have access to this claim.")
    }
  } else {
    throw new AuthorizationError("This staff role cannot access claims.")
  }

  return {
    id: claim.id,
    reference: claim.reference,
    companyId: claim.companyId,
    companyName: claim.companyName,
    shipmentId: claim.shipmentId,
    shipmentReference: claim.shipmentReference,
    claimType: claim.claimType,
    subject: claim.subject,
    description: claim.description,
    status: claim.status,
    intakeEligibility: claim.intakeEligibility,
    currency: claim.currency,
    claimedLossMinor: claim.claimedLossMinor,
    documentedRecoveryMinor: claim.documentedRecoveryMinor,
    eligibleNetLossMinor: claim.eligibleNetLossMinor,
    policyVersionId: claim.policyVersionId,
    policyPercentage: claim.policyPercentage,
    calculatedCompanyShareMinor: claim.calculatedCompanyShareMinor,
    assessmentReason: claim.assessmentReason,
    ...(isStaff ? { assessedById: claim.assessedById, approvedById: claim.approvedById } : {}),
    assessedAt: claim.assessedAt,
    decisionReason: claim.decisionReason,
    approvedAt: claim.approvedAt,
    settledMinor: claim.settledMinor,
    settledAt: claim.settledAt,
    settlementReference: claim.settlementReference,
    messages: claim.messages
      .filter((m) => isStaff || !m.isInternal)
      .map((m) => ({
        id: m.id,
        authorName: m.authorName,
        isInternal: m.isInternal,
        body: m.body,
        createdAt: m.createdAt,
      })),
    createdAt: claim.createdAt,
    updatedAt: claim.updatedAt,
  }
}

export function projectDisputeForActor(
  dispute: InvoiceDisputeInternal,
  actor: ActorSessionContext | null,
): InvoiceDisputeView {
  const assured = assertSessionAssured(actor)
  const isStaff = assured.staffRole === "operations" || assured.staffRole === "finance"

  if (isStaff) {
    if (!isStaffAssignedToCompany(assured, dispute.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
  } else if (assured.staffRole === "none") {
    const ownsCompany = findActiveMembership(assured, dispute.companyId) !== null
    const isPayer = dispute.activePayerCompanyIds.some(
      (cid) => findActiveMembership(assured, cid) !== null,
    )
    if (!ownsCompany && !isPayer) {
      throw new AuthorizationError("You do not have access to this invoice dispute.")
    }
  } else {
    throw new AuthorizationError("This staff role cannot access invoice disputes.")
  }

  return {
    id: dispute.id,
    reference: dispute.reference,
    invoiceId: dispute.invoiceId,
    invoiceNumber: dispute.invoiceNumber,
    companyId: dispute.companyId,
    companyName: dispute.companyName,
    questionedAmountMinor: dispute.questionedAmountMinor,
    currency: dispute.currency,
    reason: dispute.reason,
    status: dispute.status,
    decisionNote: dispute.decisionNote,
    adjustmentMinor: dispute.adjustmentMinor,
    decidedAt: dispute.decidedAt,
    createdAt: dispute.createdAt,
    updatedAt: dispute.updatedAt,
  }
}

export interface PaymentEventView {
  readonly id: string
  readonly provider: string
  readonly externalEventId: string
  readonly eventType: string
  readonly status: string
  readonly amountMinor: number | null
  readonly currency: string | null
  readonly occurredAt: Date
}

export interface PaymentAttemptInternal {
  readonly id: string
  readonly reference: string
  readonly invoiceId: string
  readonly invoiceNumber: string | null
  readonly companyId: string
  readonly companyName: string | null
  readonly initiatedById: string
  readonly provider: string
  readonly providerAccountId: string
  readonly providerSessionId: string
  readonly providerPaymentId: string | null
  readonly status: PaymentAttemptStatus
  readonly currency: string
  readonly amountMinor: number
  readonly refundedMinor: number
  readonly checkoutUrl: string
  readonly returnUrl: string
  readonly cancelUrl: string
  readonly failureCode: string | null
  readonly failureMessage: string | null
  readonly expiresAt: Date | null
  readonly settledAt: Date | null
  readonly settlementId: string | null
  readonly receiptId: string | null
  readonly receiptReference: string | null
  readonly activePayerCompanyIds: readonly string[]
  readonly events: readonly PaymentEventView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface PaymentAttemptView {
  readonly id: string
  readonly reference: string
  readonly invoiceId: string
  readonly invoiceNumber: string | null
  readonly companyId: string
  readonly companyName: string | null
  readonly provider: string
  readonly providerAccountId: string
  readonly providerSessionId: string
  readonly providerPaymentId: string | null
  readonly status: PaymentAttemptStatus
  readonly currency: string
  readonly amountMinor: number
  readonly refundedMinor: number
  readonly refundableRemainingMinor: number
  readonly checkoutUrl: string
  readonly failureCode: string | null
  readonly failureMessage: string | null
  readonly expiresAt: Date | null
  readonly settledAt: Date | null
  readonly settlementId: string | null
  readonly receiptId: string | null
  readonly receiptReference: string | null
  readonly events: readonly PaymentEventView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface RefundTransactionView {
  readonly id: string
  readonly reference: string
  readonly provider: string
  readonly providerAccountId: string
  readonly providerRefundId: string | null
  readonly currency: string
  readonly amountMinor: number
  readonly status: RefundTransactionStatus
  readonly failureCode: string | null
  readonly failureMessage: string | null
  readonly settledAt: Date | null
  readonly createdAt: Date
}

export interface RefundRequestInternal {
  readonly id: string
  readonly reference: string
  readonly invoiceId: string
  readonly invoiceNumber: string | null
  readonly companyId: string
  readonly companyName: string | null
  readonly paymentAttemptId: string | null
  readonly paymentAttemptReference: string | null
  readonly requestedById: string
  readonly currency: string
  readonly requestedAmountMinor: number
  readonly approvedAmountMinor: number
  readonly refundedMinor: number
  readonly reason: string
  readonly status: RefundRequestStatus
  readonly decisionNote: string | null
  readonly preparedById: string | null
  readonly preparedAt: Date | null
  readonly approvedById: string | null
  readonly approvedAt: Date | null
  readonly decidedAt: Date | null
  readonly activePayerCompanyIds: readonly string[]
  readonly transactions: readonly RefundTransactionView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface RefundRequestView {
  readonly id: string
  readonly reference: string
  readonly invoiceId: string
  readonly invoiceNumber: string | null
  readonly companyId: string
  readonly companyName: string | null
  readonly paymentAttemptId: string | null
  readonly paymentAttemptReference: string | null
  readonly currency: string
  readonly requestedAmountMinor: number
  readonly approvedAmountMinor: number
  readonly refundedMinor: number
  readonly reason: string
  readonly status: RefundRequestStatus
  readonly decisionNote: string | null
  readonly preparedById?: string | null
  readonly preparedAt: Date | null
  readonly approvedById?: string | null
  readonly approvedAt: Date | null
  readonly decidedAt: Date | null
  readonly transactions: readonly RefundTransactionView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export function assertCheckoutAllowed(input: {
  readonly status: InvoiceStatus
  readonly remainingBalanceMinor: number
  readonly requestedAmountMinor?: number
}): { readonly checkoutAmountMinor: number } {
  if (input.status === "draft" || input.status === "void") {
    throw new ConflictError(
      `Cannot start online checkout for a ${input.status} invoice.`,
      "invoice_not_payable",
    )
  }
  if (input.status === "paid" || input.remainingBalanceMinor <= 0) {
    throw new ConflictError("Invoice is already fully settled.", "invoice_already_paid")
  }

  const checkoutAmountMinor = input.requestedAmountMinor ?? input.remainingBalanceMinor
  if (checkoutAmountMinor <= 0) {
    throw new ValidationError("Checkout amount must be greater than zero.", {
      amountMinor: ["Enter a positive payment amount."],
    })
  }
  if (checkoutAmountMinor > input.remainingBalanceMinor) {
    throw new ConflictError(
      `Payment amount (${checkoutAmountMinor}) exceeds remaining invoice balance (${input.remainingBalanceMinor}).`,
      "checkout_exceeds_balance",
    )
  }

  return { checkoutAmountMinor }
}

export function shouldTransitionPaymentStatus(
  current: PaymentAttemptStatus,
  incoming: PaymentAttemptStatus,
): boolean {
  if (current === incoming) {
    return false
  }
  if (current === "succeeded") {
    // Delayed failure/expiry events never revert a confirmed payment capture.
    return false
  }
  if (incoming === "succeeded") {
    // A delayed settlement event can finalize even if a local attempt previously timed out.
    return true
  }
  if (current === "pending") {
    return (
      incoming === "processing" ||
      incoming === "failed" ||
      incoming === "expired" ||
      incoming === "cancelled"
    )
  }
  if (current === "processing") {
    return incoming === "failed" || incoming === "expired" || incoming === "cancelled"
  }
  return false
}

export function computeRefundAvailability(input: {
  readonly invoiceSettledMinor: number
  readonly invoiceRefundedMinor: number
  readonly invoiceReservedRefundMinor: number
  readonly attemptCapturedMinor?: number | null
  readonly attemptRefundedMinor?: number | null
  readonly attemptReservedRefundMinor?: number | null
}): {
  readonly invoiceAvailableMinor: number
  readonly attemptAvailableMinor: number | null
  readonly availableMinor: number
} {
  const invoiceAvailableMinor = Math.max(
    0,
    input.invoiceSettledMinor - input.invoiceRefundedMinor - input.invoiceReservedRefundMinor,
  )

  if (typeof input.attemptCapturedMinor === "number") {
    const attemptAvailableMinor = Math.max(
      0,
      input.attemptCapturedMinor -
        (input.attemptRefundedMinor ?? 0) -
        (input.attemptReservedRefundMinor ?? 0),
    )
    return {
      invoiceAvailableMinor,
      attemptAvailableMinor,
      availableMinor: Math.min(invoiceAvailableMinor, attemptAvailableMinor),
    }
  }

  return {
    invoiceAvailableMinor,
    attemptAvailableMinor: null,
    availableMinor: invoiceAvailableMinor,
  }
}

export function assertRefundAmountAvailable(input: {
  readonly amountMinor: number
  readonly availableMinor: number
}): void {
  if (input.amountMinor <= 0) {
    throw new ValidationError("Refund amount must be positive.")
  }
  if (input.amountMinor > input.availableMinor) {
    throw new ConflictError(
      `Requested refund (${input.amountMinor}) exceeds available refundable balance (${input.availableMinor}).`,
      "refund_exceeds_available_balance",
    )
  }
}

function assertActorCanReadCompanyOrPayer(
  record: { readonly companyId: string; readonly activePayerCompanyIds: readonly string[] },
  actor: ActorSessionContext | null,
  resourceLabel: string,
): { readonly assured: ActorSessionContext; readonly isStaff: boolean } {
  const assured = assertSessionAssured(actor)
  const isStaff = assured.staffRole === "operations" || assured.staffRole === "finance"

  if (isStaff) {
    if (!isStaffAssignedToCompany(assured, record.companyId)) {
      throw new AuthorizationError("You are not assigned to this customer company.")
    }
    return { assured, isStaff: true }
  }

  if (assured.staffRole === "none") {
    const ownsCompany = findActiveMembership(assured, record.companyId) !== null
    const isPayer = record.activePayerCompanyIds.some(
      (cid) => findActiveMembership(assured, cid) !== null,
    )
    if (!ownsCompany && !isPayer) {
      throw new AuthorizationError(`You do not have access to this ${resourceLabel}.`)
    }
    return { assured, isStaff: false }
  }

  throw new AuthorizationError(`This staff role cannot access ${resourceLabel}s.`)
}

export function projectPaymentAttemptForActor(
  attempt: PaymentAttemptInternal,
  actor: ActorSessionContext | null,
): PaymentAttemptView {
  assertActorCanReadCompanyOrPayer(attempt, actor, "payment")
  return {
    id: attempt.id,
    reference: attempt.reference,
    invoiceId: attempt.invoiceId,
    invoiceNumber: attempt.invoiceNumber,
    companyId: attempt.companyId,
    companyName: attempt.companyName,
    provider: attempt.provider,
    providerAccountId: attempt.providerAccountId,
    providerSessionId: attempt.providerSessionId,
    providerPaymentId: attempt.providerPaymentId,
    status: attempt.status,
    currency: attempt.currency,
    amountMinor: attempt.amountMinor,
    refundedMinor: attempt.refundedMinor,
    refundableRemainingMinor: Math.max(0, attempt.amountMinor - attempt.refundedMinor),
    checkoutUrl: attempt.checkoutUrl,
    failureCode: attempt.failureCode,
    failureMessage: attempt.failureMessage,
    expiresAt: attempt.expiresAt,
    settledAt: attempt.settledAt,
    settlementId: attempt.settlementId,
    receiptId: attempt.receiptId,
    receiptReference: attempt.receiptReference,
    events: attempt.events,
    createdAt: attempt.createdAt,
    updatedAt: attempt.updatedAt,
  }
}

export function projectRefundRequestForActor(
  refund: RefundRequestInternal,
  actor: ActorSessionContext | null,
): RefundRequestView {
  const { isStaff } = assertActorCanReadCompanyOrPayer(refund, actor, "refund")
  return {
    id: refund.id,
    reference: refund.reference,
    invoiceId: refund.invoiceId,
    invoiceNumber: refund.invoiceNumber,
    companyId: refund.companyId,
    companyName: refund.companyName,
    paymentAttemptId: refund.paymentAttemptId,
    paymentAttemptReference: refund.paymentAttemptReference,
    currency: refund.currency,
    requestedAmountMinor: refund.requestedAmountMinor,
    approvedAmountMinor: refund.approvedAmountMinor,
    refundedMinor: refund.refundedMinor,
    reason: refund.reason,
    status: refund.status,
    decisionNote: refund.decisionNote,
    ...(isStaff
      ? {
          preparedById: refund.preparedById,
          approvedById: refund.approvedById,
        }
      : {}),
    preparedAt: refund.preparedAt,
    approvedAt: refund.approvedAt,
    decidedAt: refund.decidedAt,
    transactions: refund.transactions,
    createdAt: refund.createdAt,
    updatedAt: refund.updatedAt,
  }
}
