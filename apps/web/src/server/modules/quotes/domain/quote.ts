import { createHash, randomBytes } from "node:crypto"

import {
  type ActorSessionContext,
  assertSessionAssured,
  findActiveMembership,
  isStaffAssignedToCompany,
} from "../../identity/domain/access"
import { AuthorizationError, ConflictError, ValidationError } from "../../identity/domain/errors"

export type QuoteRequestStatus =
  "draft" | "submitted" | "in_review" | "quoted" | "accepted" | "expired" | "cancelled"

export type QuoteVersionStatus = "draft" | "issued" | "superseded" | "accepted" | "expired"

export type LossApprovalStatus = "not_required" | "pending" | "approved" | "rejected"

export type QuoteChargeCategory = "freight" | "handling" | "surcharge" | "additional"

export type BookingStatus = "awaiting_carrier_confirmation" | "confirmed" | "rejected" | "cancelled"

export const QUOTES_EVENT_TYPES = {
  NOTIFY_QUOTE_SUBMITTED: "quotes.notify_quote_submitted",
  NOTIFY_QUOTE_ISSUED: "quotes.notify_quote_issued",
  NOTIFY_QUOTE_ACCEPTED: "quotes.notify_quote_accepted",
} as const

export interface CargoItemView {
  readonly id: string
  readonly goodsDescription: string
  readonly packageCount: number
  readonly grossWeightKg: number
  readonly weightUnit: string
  readonly lengthCm: number
  readonly widthCm: number
  readonly heightCm: number
  readonly dimensionUnit: string
}

export interface RouteLegView {
  readonly id: string
  readonly sequence: number
  readonly origin: string
  readonly destination: string
  readonly service: string
  readonly notes: string | null
}

export interface QuoteChargeLineInternal {
  readonly id: string
  readonly sortOrder: number
  readonly label: string
  readonly category: QuoteChargeCategory
  readonly amountMinor: number
  readonly estimatedCostMinor: number
}

export interface QuoteChargeLineCustomer {
  readonly id: string
  readonly sortOrder: number
  readonly label: string
  readonly category: QuoteChargeCategory
  readonly amountMinor: number
}

export interface QuoteVersionInternal {
  readonly id: string
  readonly quoteRequestId: string
  readonly versionNumber: number
  readonly status: QuoteVersionStatus
  readonly currency: string
  readonly totalAmountMinor: number
  readonly estimatedCarrierCostMinor: number
  readonly customerNote: string | null
  readonly internalNote: string | null
  readonly validUntil: Date
  readonly createdById: string
  readonly issuedAt: Date | null
  readonly supersededAt: Date | null
  readonly lossApprovalStatus: LossApprovalStatus
  readonly lossApprovalReason: string | null
  readonly lossApprovedById: string | null
  readonly lossApprovedAt: Date | null
  readonly createdAt: Date
  readonly chargeLines: readonly QuoteChargeLineInternal[]
}

export interface QuoteVersionPublic {
  readonly id: string
  readonly quoteRequestId: string
  readonly versionNumber: number
  readonly status: QuoteVersionStatus
  readonly currency: string
  readonly totalAmountMinor: number
  readonly estimatedCarrierCostMinor?: number
  readonly customerNote: string | null
  readonly internalNote?: string | null
  readonly validUntil: Date
  readonly issuedAt: Date | null
  readonly supersededAt: Date | null
  readonly lossApprovalStatus?: LossApprovalStatus
  readonly lossApprovalReason?: string | null
  readonly lossApprovedById?: string | null
  readonly lossApprovedAt?: Date | null
  readonly createdById?: string
  readonly createdAt: Date
  readonly chargeLines: readonly (QuoteChargeLineCustomer & {
    readonly estimatedCostMinor?: number
  })[]
}

export interface QuoteBookingSummary {
  readonly id: string
  readonly reference: string
  readonly status: BookingStatus
  readonly currency: string
  readonly agreedSellingMinor: number
  readonly createdAt: Date
}

export interface QuoteRequestInternal {
  readonly id: string
  readonly reference: string
  readonly companyId: string | null
  readonly companyName: string | null
  readonly createdById: string | null
  readonly guestName: string | null
  readonly guestEmail: string | null
  readonly guestCompanyName: string | null
  readonly origin: string
  readonly destination: string
  readonly service: string
  readonly preferredDate: Date | null
  readonly status: QuoteRequestStatus
  readonly submittedAt: Date | null
  readonly acceptedAt: Date | null
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly cargoItems: readonly CargoItemView[]
  readonly routeLegs: readonly RouteLegView[]
  readonly versions: readonly QuoteVersionInternal[]
  readonly booking: QuoteBookingSummary | null
}

export interface QuoteRequestView {
  readonly id: string
  readonly reference: string
  readonly companyId: string | null
  readonly companyName: string | null
  readonly guestName: string | null
  readonly guestEmail: string | null
  readonly guestCompanyName: string | null
  readonly origin: string
  readonly destination: string
  readonly service: string
  readonly preferredDate: Date | null
  readonly status: QuoteRequestStatus
  readonly submittedAt: Date | null
  readonly acceptedAt: Date | null
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly cargoItems: readonly CargoItemView[]
  readonly routeLegs: readonly RouteLegView[]
  readonly versions: readonly QuoteVersionPublic[]
  readonly booking: QuoteBookingSummary | null
}

export function generateClaimToken(): {
  readonly rawToken: string
  readonly tokenHash: string
} {
  const rawToken = randomBytes(24).toString("base64url")
  return {
    rawToken,
    tokenHash: hashClaimToken(rawToken),
  }
}

export function hashClaimToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim()).digest("hex")
}

export function computeVersionTotals(
  chargeLines: readonly {
    readonly amountMinor: number
    readonly estimatedCostMinor: number
  }[],
): {
  readonly totalAmountMinor: number
  readonly estimatedCarrierCostMinor: number
} {
  if (chargeLines.length === 0) {
    throw new ValidationError("At least one charge line is required.", {
      chargeLines: ["Add at least one charge line."],
    })
  }

  let totalAmountMinor = 0
  let estimatedCarrierCostMinor = 0
  for (const line of chargeLines) {
    if (!Number.isInteger(line.amountMinor) || line.amountMinor < 0) {
      throw new ValidationError("Charge line amounts must be non-negative integers.")
    }
    if (!Number.isInteger(line.estimatedCostMinor) || line.estimatedCostMinor < 0) {
      throw new ValidationError("Estimated carrier cost must be a non-negative integer.")
    }
    totalAmountMinor += line.amountMinor
    estimatedCarrierCostMinor += line.estimatedCostMinor
  }

  return { totalAmountMinor, estimatedCarrierCostMinor }
}

export function assertRouteDistinct(origin: string, destination: string): void {
  if (origin.trim().toLowerCase() === destination.trim().toLowerCase()) {
    throw new ValidationError("Choose a destination different from your origin.", {
      destination: ["Choose a destination different from your origin."],
    })
  }
}

export function assertQuoteEditableByCustomer(status: QuoteRequestStatus): void {
  if (status !== "draft") {
    throw new ConflictError(
      "Submitted or quoted requests preserve their original cargo snapshot and cannot be edited.",
      "quote_not_editable",
    )
  }
}

export function assertQuoteVersionEditable(status: QuoteVersionStatus): void {
  if (status !== "draft") {
    throw new ConflictError(
      "Issued, superseded, or accepted quote versions are immutable. Create a new revision instead.",
      "quote_version_immutable",
    )
  }
}

export function assertVersionCreatable(quoteStatus: QuoteRequestStatus): void {
  if (quoteStatus === "draft") {
    throw new ConflictError(
      "Wait until the customer submits the quote request before creating a commercial offer.",
      "quote_not_submitted",
    )
  }

  if (quoteStatus === "accepted" || quoteStatus === "cancelled" || quoteStatus === "expired") {
    throw new ConflictError(
      "Cannot create a pricing revision on an accepted, cancelled, or expired quote.",
      "quote_closed",
    )
  }
}

export function isLossMakingVersion(
  totalAmountMinor: number,
  estimatedCarrierCostMinor: number,
): boolean {
  return estimatedCarrierCostMinor > totalAmountMinor
}

export function assertVersionIssuable(input: {
  readonly quoteStatus: QuoteRequestStatus
  readonly versionStatus: QuoteVersionStatus
  readonly totalAmountMinor: number
  readonly estimatedCarrierCostMinor?: number
  readonly lossApprovalStatus?: LossApprovalStatus
  readonly lossApprovedById?: string | null
  readonly issuerUserId?: string
  readonly validUntil: Date
  readonly now: Date
}): void {
  if (input.quoteStatus === "draft") {
    throw new ConflictError(
      "Cannot issue an offer for an unsubmitted customer draft quote request.",
      "quote_not_submitted",
    )
  }

  if (
    input.quoteStatus === "accepted" ||
    input.quoteStatus === "cancelled" ||
    input.quoteStatus === "expired"
  ) {
    throw new ConflictError(
      "Cannot issue a new offer after the quote has been accepted, cancelled, or expired.",
      "quote_closed",
    )
  }

  if (input.versionStatus !== "draft") {
    throw new ConflictError("Only draft quote versions can be issued.", "quote_version_not_draft")
  }

  if (input.totalAmountMinor <= 0) {
    throw new ValidationError("Quote total selling price must be greater than zero before issue.", {
      chargeLines: ["Total selling price must be greater than zero."],
    })
  }

  if (input.validUntil.getTime() <= input.now.getTime()) {
    throw new ValidationError("Quote offer expiry must be in the future.", {
      validUntil: ["Choose an expiry date in the future."],
    })
  }

  if (
    input.estimatedCarrierCostMinor !== undefined &&
    isLossMakingVersion(input.totalAmountMinor, input.estimatedCarrierCostMinor)
  ) {
    if (
      input.lossApprovalStatus !== "approved" ||
      !input.lossApprovedById ||
      (input.issuerUserId && input.lossApprovedById === input.issuerUserId)
    ) {
      throw new ConflictError(
        "Loss-making quote versions require independent finance approval from a different user before issuance.",
        "loss_approval_required",
      )
    }
  }
}

export function assertQuoteAcceptable(input: {
  readonly quoteStatus: QuoteRequestStatus
  readonly versionStatus: QuoteVersionStatus
  readonly validUntil: Date
  readonly now: Date
}): void {
  if (input.quoteStatus === "accepted") {
    throw new ConflictError(
      "This quote request has already been accepted.",
      "quote_already_accepted",
    )
  }

  if (input.quoteStatus === "cancelled") {
    throw new ConflictError("This quote request has been cancelled.", "quote_cancelled")
  }

  if (input.versionStatus === "superseded") {
    throw new ConflictError(
      "A newer quote version has been issued. Review and accept the latest offer.",
      "quote_version_superseded",
    )
  }

  if (input.versionStatus !== "issued") {
    throw new ConflictError(
      "Only an issued quote offer can be accepted.",
      "quote_version_not_issued",
    )
  }

  if (input.validUntil.getTime() <= input.now.getTime()) {
    throw new ConflictError("This quote offer has expired.", "quote_expired")
  }
}

export function assertQuoteReadAccess(
  actor: ActorSessionContext,
  companyId: string | null,
  status?: QuoteRequestStatus,
): void {
  assertSessionAssured(actor)
  if (!companyId) {
    if (actor.staffRole === "operations" && (status === undefined || status === "submitted")) {
      return
    }
    throw new AuthorizationError("Unclaimed guest quotes cannot be accessed through portal routes.")
  }
  const membership = findActiveMembership(actor, companyId)
  if (membership) {
    return
  }
  if (isStaffAssignedToCompany(actor, companyId)) {
    return
  }
  throw new AuthorizationError("You do not have access to quotes for this company.")
}

export function assertCustomerQuoteMutation(
  actor: ActorSessionContext,
  companyId: string | null,
): void {
  assertSessionAssured(actor)
  if (!companyId || !findActiveMembership(actor, companyId)) {
    throw new AuthorizationError("Active company membership is required for this quote action.")
  }
}

export function assertOperationsQuotePricing(
  actor: ActorSessionContext,
  companyId: string | null,
): void {
  assertSessionAssured(actor)
  if (
    actor.staffRole !== "operations" ||
    !companyId ||
    !actor.staffAssignedCompanyIds.includes(companyId)
  ) {
    throw new AuthorizationError(
      "Assigned operations staff permission with verified 2FA is required to price quotes.",
    )
  }
}

export function assertFinanceLossApproval(
  actor: ActorSessionContext,
  companyId: string | null,
  versionCreatedById: string,
): void {
  assertSessionAssured(actor)
  if (
    actor.staffRole !== "finance" ||
    !companyId ||
    !actor.staffAssignedCompanyIds.includes(companyId)
  ) {
    throw new AuthorizationError(
      "Assigned finance staff permission with verified 2FA is required to approve loss-making quotes.",
    )
  }
  if (actor.userId === versionCreatedById) {
    throw new AuthorizationError(
      "An independent finance approver different from the quote preparer is required.",
      "self_approval_forbidden",
    )
  }
}

/**
 * Redacts internal carrier costs and internal staff notes for customer payloads.
 * Only operations and finance staff receive carrier cost and margin fields.
 */
export function projectQuoteForActor(
  quote: QuoteRequestInternal,
  actor: ActorSessionContext,
): QuoteRequestView {
  const canSeeInternalCosts =
    Boolean(quote.companyId) &&
    isStaffAssignedToCompany(actor, quote.companyId!) &&
    (actor.staffRole === "operations" || actor.staffRole === "finance")

  const versions: QuoteVersionPublic[] = quote.versions
    .filter((version) => canSeeInternalCosts || version.status !== "draft")
    .map((version) => ({
      id: version.id,
      quoteRequestId: version.quoteRequestId,
      versionNumber: version.versionNumber,
      status: version.status,
      currency: version.currency,
      totalAmountMinor: version.totalAmountMinor,
      ...(canSeeInternalCosts
        ? {
            estimatedCarrierCostMinor: version.estimatedCarrierCostMinor,
            lossApprovalStatus: version.lossApprovalStatus,
            lossApprovalReason: version.lossApprovalReason,
            lossApprovedById: version.lossApprovedById,
            lossApprovedAt: version.lossApprovedAt,
            createdById: version.createdById,
          }
        : {}),
      customerNote: version.customerNote,
      ...(canSeeInternalCosts ? { internalNote: version.internalNote } : {}),
      validUntil: version.validUntil,
      issuedAt: version.issuedAt,
      supersededAt: version.supersededAt,
      createdAt: version.createdAt,
      chargeLines: version.chargeLines.map((line) => ({
        id: line.id,
        sortOrder: line.sortOrder,
        label: line.label,
        category: line.category,
        amountMinor: line.amountMinor,
        ...(canSeeInternalCosts ? { estimatedCostMinor: line.estimatedCostMinor } : {}),
      })),
    }))

  return {
    id: quote.id,
    reference: quote.reference,
    companyId: quote.companyId,
    companyName: quote.companyName,
    guestName: quote.guestName,
    guestEmail: quote.guestEmail,
    guestCompanyName: quote.guestCompanyName,
    origin: quote.origin,
    destination: quote.destination,
    service: quote.service,
    preferredDate: quote.preferredDate,
    status: quote.status,
    submittedAt: quote.submittedAt,
    acceptedAt: quote.acceptedAt,
    createdAt: quote.createdAt,
    updatedAt: quote.updatedAt,
    cargoItems: quote.cargoItems,
    routeLegs: quote.routeLegs,
    versions,
    booking: quote.booking,
  }
}
