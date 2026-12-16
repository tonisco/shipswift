import type {
  QuoteChargeCategory,
  QuoteRequestInternal,
  QuoteRequestStatus,
  QuoteVersionInternal,
} from "../domain/quote"

export interface CargoPersistenceInput {
  readonly goodsDescription: string
  readonly packageCount: number
  readonly grossWeightKg: number
  readonly lengthCm: number
  readonly widthCm: number
  readonly heightCm: number
}

export interface ChargeLinePersistenceInput {
  readonly label: string
  readonly category: QuoteChargeCategory
  readonly amountMinor: number
  readonly estimatedCostMinor: number
}

export interface DashboardSummaryData {
  readonly roleView: "customer" | "staff"
  readonly activeCompanyId: string | null
  readonly activeCompanyName: string | null
  readonly metrics: {
    readonly totalQuotes: number
    readonly pendingReviewQuotes: number
    readonly issuedOffers: number
    readonly acceptedQuotes: number
    readonly bookingsAwaitingConfirmation: number
    readonly openInquiries?: number
    readonly assignedCustomers?: number
  }
  readonly recentQuotes: readonly QuoteRequestInternal[]
}

export interface QuoteListCursor {
  readonly createdAt: Date
  readonly id: string
}

export interface QuoteListPageInternal {
  readonly items: readonly QuoteRequestInternal[]
  readonly hasMore: boolean
}

export interface CreateCompanyQuoteResult {
  readonly quote: QuoteRequestInternal
  readonly idempotentReplay: boolean
}

export interface AcceptQuoteResult {
  readonly bookingId: string
  readonly reference: string
  readonly status: "awaiting_carrier_confirmation"
  readonly quoteId: string
  readonly versionId: string
  readonly currency: string
  readonly agreedSellingMinor: number
  readonly idempotentReplay: boolean
}

export interface QuotesRepository {
  createPublicQuoteRequestAtomic(input: {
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
  }): Promise<QuoteRequestInternal>

  claimGuestQuoteAtomic(input: {
    readonly claimTokenHash: string
    readonly userId: string
    readonly userEmail: string
    readonly companyId: string
    readonly requestId: string
  }): Promise<QuoteRequestInternal>

  createCompanyQuoteRequestAtomic(input: {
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
  }): Promise<CreateCompanyQuoteResult>

  listQuotesForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly includeUnclaimedSubmitted?: boolean
    readonly status?: QuoteRequestStatus
    readonly search?: string
    readonly cursor?: QuoteListCursor
    readonly limit: number
  }): Promise<QuoteListPageInternal>

  getQuoteById(quoteId: string): Promise<QuoteRequestInternal | null>

  updateQuoteDraftAtomic(input: {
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
  }): Promise<QuoteRequestInternal>

  createQuoteVersionAtomic(input: {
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
  }): Promise<QuoteVersionInternal>

  updateQuoteVersionAtomic(input: {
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
  }): Promise<QuoteVersionInternal>

  approveQuoteVersionLossAtomic(input: {
    readonly quoteId: string
    readonly versionId: string
    readonly approverId: string
    readonly reason: string
    readonly requestId: string
  }): Promise<QuoteVersionInternal>

  issueQuoteVersionAtomic(input: {
    readonly quoteId: string
    readonly versionId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<{
    readonly quote: QuoteRequestInternal
    readonly issuedVersion: QuoteVersionInternal
    readonly customerEmail: string | null
  }>

  acceptQuoteOfferAtomic(input: {
    readonly quoteId: string
    readonly companyId: string
    readonly versionId: string
    readonly actorId: string
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly requestId: string
  }): Promise<AcceptQuoteResult>

  getDashboardSummary(input: {
    readonly roleView: "customer" | "staff"
    readonly companyIds: readonly string[]
    readonly activeCompanyId: string | null
    readonly includeStaffQueues: boolean
  }): Promise<DashboardSummaryData>
}
