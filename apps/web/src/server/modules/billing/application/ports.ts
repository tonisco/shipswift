import type {
  ClaimInternal,
  ClaimStatus,
  ClaimType,
  InvoiceDisputeInternal,
  InvoiceDisputeStatus,
  InvoiceInternal,
  InvoiceLineKind,
  InvoiceStatus,
  LossPolicyView,
  PaymentAttemptInternal,
  PaymentAttemptStatus,
  PaymentProviderName,
  ReceiptView,
  RefundRequestInternal,
  SettlementMethod,
  SettlementView,
} from "../domain/billing"

export interface GatewayCheckoutSessionResult {
  readonly provider: PaymentProviderName
  readonly providerAccountId: string
  readonly providerSessionId: string
  readonly providerPaymentId: string | null
  readonly checkoutUrl: string
  readonly expiresAt: Date | null
}

export interface GatewayPaymentStatusResult {
  readonly status: PaymentAttemptStatus
  readonly providerPaymentId: string | null
  readonly amountMinor: number | null
  readonly currency: string | null
  readonly failureCode: string | null
  readonly failureMessage: string | null
  readonly settledAt: Date | null
  readonly rawPayload: Record<string, unknown>
}

export interface GatewayRefundResult {
  readonly linkedRefundTransactionId?: string | null
  readonly providerRefundId: string
  readonly status: "pending" | "succeeded" | "failed"
  readonly amountMinor: number | null
  readonly currency: string | null
  readonly failureCode: string | null
  readonly failureMessage: string | null
  readonly settledAt: Date | null
  readonly rawPayload: Record<string, unknown>
}

export interface GatewayWebhookParsedEvent {
  readonly provider: PaymentProviderName
  readonly externalEventId: string
  readonly eventType: string
  readonly kind: "payment" | "refund" | "ignored"
  readonly paymentAttemptId: string | null
  readonly providerSessionId: string | null
  readonly providerPaymentId: string | null
  readonly refundRequestId: string | null
  readonly refundTransactionId: string | null
  readonly providerRefundId: string | null
  readonly paymentStatus?: PaymentAttemptStatus
  readonly refundStatus?: "pending" | "succeeded" | "failed"
  readonly amountMinor: number | null
  readonly currency: string | null
  readonly failureCode: string | null
  readonly failureMessage: string | null
  readonly occurredAt: Date
  readonly rawPayload: Record<string, unknown>
}

export interface PaymentGateway {
  readonly provider: PaymentProviderName
  readonly providerAccountId: string

  createCheckoutSession(input: {
    readonly paymentAttemptId: string
    readonly reference: string
    readonly invoiceId: string
    readonly invoiceNumber: string
    readonly companyId: string
    readonly customerEmail: string | null
    readonly amountMinor: number
    readonly currency: string
    readonly returnUrl: string
    readonly cancelUrl: string
    readonly idempotencyKey: string
  }): Promise<GatewayCheckoutSessionResult>

  fetchPaymentStatus(input: {
    readonly paymentAttemptId: string
    readonly providerSessionId: string
    readonly providerPaymentId: string | null
  }): Promise<GatewayPaymentStatusResult>

  createRefund(input: {
    readonly refundRequestId: string
    readonly refundTransactionId: string
    readonly paymentAttemptId: string
    readonly providerPaymentId: string
    readonly amountMinor: number
    readonly currency: string
    readonly reason: string
    readonly idempotencyKey: string
  }): Promise<GatewayRefundResult>

  fetchRefundStatus(input: {
    readonly refundTransactionId: string
    readonly providerRefundId: string
  }): Promise<GatewayRefundResult>

  verifyAndParseWebhook(input: {
    readonly rawBody: string
    readonly headers: Headers
  }): GatewayWebhookParsedEvent
}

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
    readonly status?: ClaimStatus
    readonly search?: string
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
    readonly pendingPayments: number
    readonly openRefunds: number
  }>

  findPaymentAttemptById(paymentAttemptId: string): Promise<PaymentAttemptInternal | null>

  listPaymentAttemptsForInvoice(invoiceId: string): Promise<readonly PaymentAttemptInternal[]>

  listCapturedPayments(invoiceIds: readonly string[]): Promise<
    readonly {
      invoiceId: string
      id: string
      reference: string
      settlementId: string | null
      amountMinor: number
      refundedMinor: number
      failureCode: string | null
    }[]
  >
  listReservedRefundAmounts(invoiceIds: readonly string[]): Promise<
    readonly {
      invoiceId: string
      paymentAttemptId: string | null
      approvedAmountMinor: number
    }[]
  >
  listPendingPaymentAttemptIds(limit?: number): Promise<readonly string[]>

  listPendingRefunds(limit: number): Promise<
    readonly {
      id: string
      refundRequestId: string
      provider: string
      providerAccountId: string
      providerRefundId: string
    }[]
  >
  checkCheckoutIdempotency(input: {
    readonly invoiceId: string
    readonly actorId: string
    readonly idempotencyKey: string
    readonly requestHash: string
  }): Promise<
    | { readonly hit: true; readonly paymentAttempt: PaymentAttemptInternal }
    | { readonly hit: false }
  >

  getInvoiceForCheckoutCheck(invoiceId: string): Promise<{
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
  } | null>

  createPaymentAttemptAtomic(input: {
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
  }>

  finishCheckout(
    id: string,
    session: GatewayCheckoutSessionResult | null,
    releaseIdempotencyScopeKey?: string,
  ): Promise<PaymentAttemptInternal>

  applyProviderPaymentEventAtomic(input: {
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
  }>

  createRefundRequestAtomic(input: {
    readonly invoiceId: string
    readonly paymentAttemptId: string | null
    readonly requestedAmountMinor: number
    readonly offlineSettlement?: boolean
    readonly reason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{ readonly refund: RefundRequestInternal; readonly idempotentReplay: boolean }>

  listRefundsForScope(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly invoiceId?: string
    readonly limit: number
    readonly cursor?: BillingListCursor | null
  }): Promise<{
    readonly items: readonly RefundRequestInternal[]
    readonly nextCursor: string | null
  }>

  findRefundById(refundId: string): Promise<RefundRequestInternal | null>

  prepareRefundAtomic(input: {
    readonly refundId: string
    readonly approvedAmountMinor: number
    readonly decisionNote: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<RefundRequestInternal>

  declineRefundAtomic(input: {
    readonly refundId: string
    readonly decisionNote: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<RefundRequestInternal>

  reserveApprovedRefundForExecutionAtomic(input: {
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
  }>

  applyProviderRefundResultAtomic(input: {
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
  }>
}
