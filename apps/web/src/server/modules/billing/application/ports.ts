import type {
  ClaimInternal,
  ClaimType,
  InvoiceDisputeInternal,
  InvoiceDisputeStatus,
  InvoiceInternal,
  InvoiceLineKind,
  InvoiceStatus,
  LossPolicyView,
  ReceiptView,
  SettlementMethod,
  SettlementView,
} from "../domain/billing"

export interface BillingListCursor {
  readonly createdAt: Date
  readonly id: string
}

export interface InvoiceLineInput {
  readonly kind: InvoiceLineKind
  readonly description: string
  readonly quantity: number
  readonly unitAmountMinor: number
  readonly evidenceNote?: string | null
  readonly evidenceDocumentId?: string | null
}

export interface BillingRepository {
  createInvoiceAtomic(input: {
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
  }): Promise<{ readonly invoice: InvoiceInternal; readonly idempotentReplay: boolean }>

  listInvoicesForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly status?: InvoiceStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{ readonly items: readonly InvoiceInternal[]; readonly nextCursor: string | null }>

  findInvoiceById(invoiceId: string): Promise<InvoiceInternal | null>

  updateDraftInvoiceAtomic(input: {
    readonly invoiceId: string
    readonly dueDate?: Date
    readonly notes?: string | null
    readonly currency?: string
    readonly lines?: readonly InvoiceLineInput[]
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal>

  addCarrierCostLinesAtomic(input: {
    readonly invoiceId: string
    readonly lines: readonly InvoiceLineInput[]
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal>

  proposeCustomerAdjustmentLineAtomic(input: {
    readonly invoiceId: string
    readonly line: InvoiceLineInput
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal>

  approveAdjustmentLineAtomic(input: {
    readonly invoiceId: string
    readonly lineId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal>

  customerApproveAdjustmentAtomic(input: {
    readonly invoiceId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal>

  issueInvoiceAtomic(input: {
    readonly invoiceId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceInternal>

  recordSettlementAtomic(input: {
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
  }>

  findReceiptById(receiptId: string): Promise<{
    readonly receipt: ReceiptView
    readonly activePayerCompanyIds: readonly string[]
  } | null>

  getActiveLossPolicy(): Promise<LossPolicyView | null>

  createLossPolicyAtomic(input: {
    readonly companySharePercent: number
    readonly termsSummary: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<LossPolicyView>

  createClaimAtomic(input: {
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
  }): Promise<{ readonly claim: ClaimInternal; readonly idempotentReplay: boolean }>

  listClaimsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{ readonly items: readonly ClaimInternal[]; readonly nextCursor: string | null }>

  findClaimById(claimId: string): Promise<ClaimInternal | null>

  addClaimMessageAtomic(input: {
    readonly claimId: string
    readonly body: string
    readonly isInternal: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<ClaimInternal>

  operationalReviewClaimAtomic(input: {
    readonly claimId: string
    readonly status: "under_review" | "more_info_needed"
    readonly note: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<ClaimInternal>

  prepareClaimAssessmentAtomic(input: {
    readonly claimId: string
    readonly claimedLossMinor: number
    readonly documentedRecoveryMinor: number
    readonly assessmentReason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly claim: ClaimInternal; readonly idempotentReplay: boolean }>

  decideClaimApprovalAtomic(input: {
    readonly claimId: string
    readonly decision: "approved" | "declined"
    readonly decisionReason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly claim: ClaimInternal; readonly idempotentReplay: boolean }>

  settleClaimAtomic(input: {
    readonly claimId: string
    readonly settlementReference: string
    readonly settledMinor: number
    readonly decisionReason?: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly claim: ClaimInternal; readonly idempotentReplay: boolean }>

  createInvoiceDisputeAtomic(input: {
    readonly invoiceId: string
    readonly questionedAmountMinor: number
    readonly reason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly dispute: InvoiceDisputeInternal; readonly idempotentReplay: boolean }>

  listDisputesForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{
    readonly items: readonly InvoiceDisputeInternal[]
    readonly nextCursor: string | null
  }>

  findDisputeById(disputeId: string): Promise<InvoiceDisputeInternal | null>

  decideInvoiceDisputeAtomic(input: {
    readonly disputeId: string
    readonly status: InvoiceDisputeStatus
    readonly decisionNote: string
    readonly adjustmentMinor?: number
    readonly approveAdjustment: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<InvoiceDisputeInternal>

  getDashboardBillingAggregatesForScope(input: {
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
  }>
}
