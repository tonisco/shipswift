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
export type SettlementMethod = "bank_transfer" | "wire" | "cheque" | "manual_verified" | "card"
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
  readonly remainingBalanceMinor: number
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

export function generateBillingReference(prefix: "INV" | "STL" | "RCT" | "CLM" | "DSP"): string {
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
  readonly customerApprovalContext?: {
    readonly customerApprovalRequired: boolean
    readonly customerApprovedAt: Date | null
  }
}): {
  readonly totalMinor: number
  readonly creditedMinor: number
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
  const remainingBalanceMinor = Math.max(0, netCustomerPayable - input.settledMinor)

  return {
    totalMinor,
    creditedMinor,
    actualCarrierCostMinor,
    remainingBalanceMinor,
  }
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

  const netPayable = Math.max(0, invoice.totalMinor - invoice.creditedMinor)
  const remainingBalanceMinor = Math.max(0, netPayable - invoice.settledMinor)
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
    remainingBalanceMinor,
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
