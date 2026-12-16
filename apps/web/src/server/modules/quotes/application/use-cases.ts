import { createHash } from "node:crypto"

import type { AdminRepository } from "../../admin/application/ports"
import { matchQuoteRate } from "../../admin/domain/admin"
import {
  type ActorSessionContext,
  assertEmailVerified,
  assertSessionAssured,
  findActiveMembership,
  isStaffAssignedToCompany,
  isStaffRole,
} from "../../identity/domain/access"
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../identity/domain/errors"
import {
  assertCustomerQuoteMutation,
  assertFinanceLossApproval,
  assertOperationsQuotePricing,
  assertQuoteEditableByCustomer,
  assertQuoteReadAccess,
  assertRouteDistinct,
  computeVersionTotals,
  generateClaimToken,
  hashClaimToken,
  isLossMakingVersion,
  projectQuoteForActor,
  type QuoteChargeCategory,
  type QuoteRequestStatus,
  type QuoteRequestView,
  type QuoteVersionPublic,
} from "../domain/quote"
import type {
  AcceptQuoteResult,
  CargoPersistenceInput,
  ChargeLinePersistenceInput,
  DashboardSummaryData,
  QuoteListCursor,
  QuotesRepository,
} from "./ports"

export interface QuoteListPageView {
  readonly items: readonly QuoteRequestView[]
  readonly nextCursor: string | null
}

function encodeQuoteCursor(cursor: { readonly createdAt: Date; readonly id: string }): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: cursor.createdAt.toISOString(),
      id: cursor.id,
    }),
    "utf8",
  ).toString("base64url")
}

function decodeQuoteCursor(rawCursor: string): QuoteListCursor {
  try {
    const parsed = JSON.parse(Buffer.from(rawCursor, "base64url").toString("utf8")) as {
      createdAt?: string
      id?: string
    }
    if (!parsed || typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      throw new Error("Invalid cursor structure")
    }
    const createdAt = new Date(parsed.createdAt)
    if (Number.isNaN(createdAt.getTime()) || parsed.id.length === 0) {
      throw new Error("Invalid cursor date or id")
    }
    return { createdAt, id: parsed.id }
  } catch {
    throw new ValidationError("Invalid quote pagination cursor.")
  }
}

function parsePreferredDate(raw: string | null | undefined): Date | null {
  if (!raw || raw.trim().length === 0) {
    return null
  }
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError("Enter a valid preferred date.", {
      preferredDate: ["Enter a valid date."],
    })
  }
  return parsed
}

function parseFutureDate(raw: string): Date {
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError("Enter a valid expiry date.", {
      validUntil: ["Enter a valid date."],
    })
  }
  return parsed
}

function hashRequestPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex")
}

export async function submitPublicQuoteRequest(
  repo: QuotesRepository,
  input: {
    readonly guestName: string
    readonly guestEmail: string
    readonly guestCompanyName: string
    readonly origin: string
    readonly destination: string
    readonly service: string
    readonly preferredDate?: string | null
    readonly cargo: CargoPersistenceInput
    readonly requestId: string
  },
): Promise<{
  readonly quoteId: string
  readonly reference: string
  readonly status: QuoteRequestStatus
  readonly claimToken: string
  readonly claimExpiresAt: Date
}> {
  assertRouteDistinct(input.origin, input.destination)
  const { rawToken, tokenHash } = generateClaimToken()
  const claimTokenExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

  const created = await repo.createPublicQuoteRequestAtomic({
    guestName: input.guestName.trim(),
    guestEmail: input.guestEmail.trim().toLowerCase(),
    guestCompanyName: input.guestCompanyName.trim(),
    claimTokenHash: tokenHash,
    claimTokenExpiresAt,
    origin: input.origin.trim(),
    destination: input.destination.trim(),
    service: input.service,
    preferredDate: parsePreferredDate(input.preferredDate),
    cargo: {
      goodsDescription: input.cargo.goodsDescription.trim(),
      packageCount: input.cargo.packageCount,
      grossWeightKg: input.cargo.grossWeightKg,
      lengthCm: input.cargo.lengthCm,
      widthCm: input.cargo.widthCm,
      heightCm: input.cargo.heightCm,
    },
    requestId: input.requestId,
  })

  return {
    quoteId: created.id,
    reference: created.reference,
    status: created.status,
    claimToken: rawToken,
    claimExpiresAt: claimTokenExpiresAt,
  }
}

export async function claimGuestQuoteRequest(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly claimToken: string
    readonly requestId: string
  },
): Promise<QuoteRequestView> {
  const verified = assertSessionAssured(actor)
  assertEmailVerified(verified)

  const companyId = verified.activeCompanyId ?? verified.memberships[0]?.companyId ?? null
  if (!companyId || !findActiveMembership(verified, companyId)) {
    throw new AuthorizationError(
      "Create or select a company workspace before claiming a guest quote request.",
      "company_required",
    )
  }

  const claimed = await repo.claimGuestQuoteAtomic({
    claimTokenHash: hashClaimToken(input.claimToken),
    userId: verified.userId,
    userEmail: verified.email,
    companyId,
    requestId: input.requestId,
  })

  return projectQuoteForActor(claimed, verified)
}

export async function listQuotesForActor(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly companyId?: string
    readonly status?: QuoteRequestStatus
    readonly search?: string
    readonly cursor?: string
    readonly limit?: number
  } = {},
): Promise<QuoteListPageView> {
  const user = assertSessionAssured(actor)
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
  const parsedCursor = input.cursor ? decodeQuoteCursor(input.cursor) : undefined
  const trimmedSearch = input.search?.trim() || undefined

  let page
  if (user.staffRole === "operations" || user.staffRole === "finance") {
    if (input.companyId && !isStaffAssignedToCompany(user, input.companyId)) {
      throw new AuthorizationError(
        "Requested company quotes are outside your assigned staff scope.",
      )
    }
    const companyIds = input.companyId ? [input.companyId] : user.staffAssignedCompanyIds
    page = await repo.listQuotesForCompanies({
      companyIds,
      includeUnclaimedSubmitted: user.staffRole === "operations" && !input.companyId,
      status: input.status,
      search: trimmedSearch,
      cursor: parsedCursor,
      limit,
    })
  } else if (isStaffRole(user.staffRole)) {
    throw new AuthorizationError("Operations, finance, or company membership is required.")
  } else {
    const targetCompanyId =
      input.companyId ?? user.activeCompanyId ?? user.memberships[0]?.companyId ?? null
    if (!targetCompanyId || !findActiveMembership(user, targetCompanyId)) {
      throw new AuthorizationError("Active company membership is required to view quotes.")
    }

    page = await repo.listQuotesForCompanies({
      companyIds: [targetCompanyId],
      status: input.status,
      search: trimmedSearch,
      cursor: parsedCursor,
      limit,
    })
  }

  const lastItem = page.items[page.items.length - 1]
  const nextCursor =
    page.hasMore && lastItem
      ? encodeQuoteCursor({ createdAt: lastItem.createdAt, id: lastItem.id })
      : null

  return {
    items: page.items.map((quote) => projectQuoteForActor(quote, user)),
    nextCursor,
  }
}

export async function createCompanyQuoteRequest(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly companyId?: string
    readonly origin: string
    readonly destination: string
    readonly service: string
    readonly preferredDate?: string | null
    readonly submitImmediately: boolean
    readonly cargo: CargoPersistenceInput
    readonly idempotencyKey?: string
    readonly requestId: string
  },
): Promise<{ readonly quote: QuoteRequestView; readonly idempotentReplay: boolean }> {
  const user = assertSessionAssured(actor)
  assertRouteDistinct(input.origin, input.destination)

  const targetCompanyId =
    input.companyId ?? user.activeCompanyId ?? user.memberships[0]?.companyId ?? null
  if (!targetCompanyId) {
    throw new AuthorizationError("Select or create a company before creating a quote request.")
  }

  const hasCustomerMembership = Boolean(findActiveMembership(user, targetCompanyId))
  const hasAssignedOps =
    user.staffRole === "operations" && isStaffAssignedToCompany(user, targetCompanyId)

  if (!hasCustomerMembership && !hasAssignedOps) {
    throw new AuthorizationError("You do not have permission to create quotes for this company.")
  }

  const normalizedCargo: CargoPersistenceInput = {
    goodsDescription: input.cargo.goodsDescription.trim(),
    packageCount: input.cargo.packageCount,
    grossWeightKg: input.cargo.grossWeightKg,
    lengthCm: input.cargo.lengthCm,
    widthCm: input.cargo.widthCm,
    heightCm: input.cargo.heightCm,
  }
  const normalizedPayload = {
    companyId: targetCompanyId,
    origin: input.origin.trim(),
    destination: input.destination.trim(),
    service: input.service,
    preferredDate: input.preferredDate ?? null,
    submitImmediately: input.submitImmediately,
    cargo: normalizedCargo,
  }

  const trimmedKey = input.idempotencyKey?.trim()
  if (input.submitImmediately) {
    if (!trimmedKey || trimmedKey.length < 8 || trimmedKey.length > 160) {
      throw new ValidationError(
        "A valid Idempotency-Key header is required when submitting a quote request.",
        {
          idempotencyKey: ["Provide an Idempotency-Key header between 8 and 160 characters."],
        },
      )
    }
  } else if (trimmedKey && (trimmedKey.length < 8 || trimmedKey.length > 160)) {
    throw new ValidationError("Idempotency-Key must be between 8 and 160 characters.", {
      idempotencyKey: ["Provide an Idempotency-Key header between 8 and 160 characters."],
    })
  }

  const scopedKey = trimmedKey ? `${user.userId}:${targetCompanyId}:${trimmedKey}` : undefined
  const result = await repo.createCompanyQuoteRequestAtomic({
    companyId: targetCompanyId,
    createdById: user.userId,
    origin: normalizedPayload.origin,
    destination: normalizedPayload.destination,
    service: normalizedPayload.service,
    preferredDate: parsePreferredDate(input.preferredDate),
    submitImmediately: input.submitImmediately,
    cargo: normalizedCargo,
    ...(scopedKey
      ? { idempotencyKey: scopedKey, requestHash: hashRequestPayload(normalizedPayload) }
      : {}),
    requestId: input.requestId,
  })

  return {
    quote: projectQuoteForActor(result.quote, user),
    idempotentReplay: result.idempotentReplay,
  }
}

export async function getQuoteDetailForActor(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  quoteId: string,
): Promise<QuoteRequestView> {
  const user = assertSessionAssured(actor)
  const quote = await repo.getQuoteById(quoteId)
  if (!quote) {
    throw new NotFoundError("Quote request not found.")
  }
  assertQuoteReadAccess(user, quote.companyId, quote.status)
  return projectQuoteForActor(quote, user)
}

export async function updateQuoteDraftForCustomer(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  quoteId: string,
  input: {
    readonly origin?: string
    readonly destination?: string
    readonly service?: string
    readonly preferredDate?: string | null
    readonly submit?: boolean
    readonly cargo?: CargoPersistenceInput
    readonly idempotencyKey?: string
    readonly requestId: string
  },
): Promise<QuoteRequestView> {
  const user = assertSessionAssured(actor)
  const trimmedKey = input.idempotencyKey?.trim()
  if (input.submit) {
    if (!trimmedKey || trimmedKey.length < 8 || trimmedKey.length > 160) {
      throw new ValidationError(
        "A valid Idempotency-Key header is required when submitting a quote draft.",
        {
          idempotencyKey: ["Provide an Idempotency-Key header between 8 and 160 characters."],
        },
      )
    }
  } else if (trimmedKey && (trimmedKey.length < 8 || trimmedKey.length > 160)) {
    throw new ValidationError("Idempotency-Key must be between 8 and 160 characters.", {
      idempotencyKey: ["Provide an Idempotency-Key header between 8 and 160 characters."],
    })
  }

  const existing = await repo.getQuoteById(quoteId)
  if (!existing) {
    throw new NotFoundError("Quote request not found.")
  }

  assertCustomerQuoteMutation(user, existing.companyId)
  if (!trimmedKey) {
    assertQuoteEditableByCustomer(existing.status)
  }

  const nextOrigin = input.origin?.trim() ?? existing.origin
  const nextDestination = input.destination?.trim() ?? existing.destination
  assertRouteDistinct(nextOrigin, nextDestination)

  const normalizedCargo = input.cargo
    ? {
        goodsDescription: input.cargo.goodsDescription.trim(),
        packageCount: input.cargo.packageCount,
        grossWeightKg: input.cargo.grossWeightKg,
        lengthCm: input.cargo.lengthCm,
        widthCm: input.cargo.widthCm,
        heightCm: input.cargo.heightCm,
      }
    : undefined

  const requestHash = trimmedKey
    ? hashRequestPayload({
        quoteId,
        origin: input.origin?.trim() ?? null,
        destination: input.destination?.trim() ?? null,
        service: input.service ?? null,
        preferredDate: input.preferredDate ?? null,
        submit: Boolean(input.submit),
        cargo: normalizedCargo ?? null,
      })
    : undefined

  const updated = await repo.updateQuoteDraftAtomic({
    quoteId,
    actorId: user.userId,
    companyId: existing.companyId ?? undefined,
    origin: input.origin?.trim(),
    destination: input.destination?.trim(),
    service: input.service,
    preferredDate:
      input.preferredDate !== undefined ? parsePreferredDate(input.preferredDate) : undefined,
    submit: input.submit,
    cargo: normalizedCargo,
    ...(trimmedKey && requestHash
      ? {
          idempotencyKey: `${user.userId}:${existing.companyId ?? "none"}:${quoteId}:${trimmedKey}`,
          requestHash,
        }
      : {}),
    requestId: input.requestId,
  })

  return projectQuoteForActor(updated, user)
}

export async function getConfiguredQuoteRate(
  repo: Pick<AdminRepository, "listServiceAreas" | "listRateRules">,
  quote: Pick<QuoteRequestView, "origin" | "destination" | "service" | "cargoItems">,
) {
  const filters = { service: quote.service, status: "active" as const }
  const [rules, areas] = await Promise.all([
    repo.listRateRules(filters),
    repo.listServiceAreas(filters),
  ])
  return matchQuoteRate(rules, areas, quote, new Date())
}

export async function createQuoteOfferVersion(
  repo: QuotesRepository,
  rates: AdminRepository,
  actor: ActorSessionContext | null,
  quoteId: string,
  input: {
    readonly rateRuleVersionId?: string
    readonly currency: string
    readonly validUntil: string
    readonly customerNote?: string | null
    readonly internalNote?: string | null
    readonly chargeLines: readonly {
      readonly label: string
      readonly category: QuoteChargeCategory
      readonly amountMinor: number
      readonly estimatedCostMinor: number
    }[]
    readonly requestId: string
  },
): Promise<QuoteVersionPublic> {
  const user = assertSessionAssured(actor)
  const existing = await repo.getQuoteById(quoteId)
  if (!existing) {
    throw new NotFoundError("Quote request not found.")
  }

  assertOperationsQuotePricing(user, existing.companyId)
  if (existing.status === "accepted" || existing.status === "cancelled") {
    throw new ConflictError(
      "Cannot create a pricing revision on an accepted or cancelled quote.",
      "quote_closed",
    )
  }

  const lines: ChargeLinePersistenceInput[] = input.chargeLines.map((line) => ({
    label: line.label.trim(),
    category: line.category,
    amountMinor: line.amountMinor,
    estimatedCostMinor: line.estimatedCostMinor,
  }))
  const configured = await getConfiguredQuoteRate(rates, existing)
  const base = lines.find((line) => line.category === "freight")
  const matches =
    configured &&
    base &&
    input.currency === configured.currency &&
    base.amountMinor === configured.amountMinor &&
    base.estimatedCostMinor === configured.estimatedCostMinor
  if (input.rateRuleVersionId && (!matches || configured?.versionId !== input.rateRuleVersionId)) {
    throw new ConflictError(
      "The selected rate or coverage has changed. Reload the quote before saving.",
      "quote_rate_changed",
    )
  }
  const totals = computeVersionTotals(lines)

  return repo.createQuoteVersionAtomic({
    rateRuleVersionId: matches ? configured.versionId : null,
    quoteId,
    actorId: user.userId,
    currency: input.currency.trim().toUpperCase(),
    totalAmountMinor: totals.totalAmountMinor,
    estimatedCarrierCostMinor: totals.estimatedCarrierCostMinor,
    validUntil: parseFutureDate(input.validUntil),
    customerNote: input.customerNote?.trim() || null,
    internalNote: input.internalNote?.trim() || null,
    chargeLines: lines,
    requestId: input.requestId,
  })
}

export async function updateQuoteOfferVersion(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  quoteId: string,
  versionId: string,
  input: {
    readonly currency?: string
    readonly validUntil?: string
    readonly customerNote?: string | null
    readonly internalNote?: string | null
    readonly chargeLines?: readonly {
      readonly label: string
      readonly category: QuoteChargeCategory
      readonly amountMinor: number
      readonly estimatedCostMinor: number
    }[]
    readonly requestId: string
  },
): Promise<QuoteVersionPublic> {
  const user = assertSessionAssured(actor)
  const existing = await repo.getQuoteById(quoteId)
  if (!existing) {
    throw new NotFoundError("Quote request not found.")
  }

  assertOperationsQuotePricing(user, existing.companyId)

  let lines: ChargeLinePersistenceInput[] | undefined
  let totals:
    { readonly totalAmountMinor: number; readonly estimatedCarrierCostMinor: number } | undefined
  if (input.chargeLines) {
    lines = input.chargeLines.map((line) => ({
      label: line.label.trim(),
      category: line.category,
      amountMinor: line.amountMinor,
      estimatedCostMinor: line.estimatedCostMinor,
    }))
    totals = computeVersionTotals(lines)
  }

  return repo.updateQuoteVersionAtomic({
    quoteId,
    versionId,
    actorId: user.userId,
    currency: input.currency?.trim().toUpperCase(),
    totalAmountMinor: totals?.totalAmountMinor,
    estimatedCarrierCostMinor: totals?.estimatedCarrierCostMinor,
    validUntil: input.validUntil ? parseFutureDate(input.validUntil) : undefined,
    customerNote: input.customerNote !== undefined ? input.customerNote?.trim() || null : undefined,
    internalNote: input.internalNote !== undefined ? input.internalNote?.trim() || null : undefined,
    chargeLines: lines,
    requestId: input.requestId,
  })
}

export async function approveLossMakingQuoteVersionForFinance(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  quoteId: string,
  versionId: string,
  input: { readonly reason: string; readonly requestId: string },
): Promise<QuoteVersionPublic> {
  const user = assertSessionAssured(actor)
  const existing = await repo.getQuoteById(quoteId)
  if (!existing) {
    throw new NotFoundError("Quote request not found.")
  }

  const version = existing.versions.find((v) => v.id === versionId)
  if (!version) {
    throw new NotFoundError("Quote version not found.")
  }

  assertFinanceLossApproval(user, existing.companyId, version.createdById)
  if (!isLossMakingVersion(version.totalAmountMinor, version.estimatedCarrierCostMinor)) {
    throw new ConflictError(
      "Only loss-making quote versions (selling total below estimated carrier cost) require finance loss approval.",
      "loss_approval_not_required",
    )
  }

  return repo.approveQuoteVersionLossAtomic({
    quoteId,
    versionId,
    approverId: user.userId,
    reason: input.reason.trim(),
    requestId: input.requestId,
  })
}

export async function issueQuoteOfferVersion(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  quoteId: string,
  versionId: string,
  requestId: string,
): Promise<QuoteRequestView> {
  const user = assertSessionAssured(actor)
  const existing = await repo.getQuoteById(quoteId)
  if (!existing) {
    throw new NotFoundError("Quote request not found.")
  }

  assertOperationsQuotePricing(user, existing.companyId)

  const issued = await repo.issueQuoteVersionAtomic({
    quoteId,
    versionId,
    actorId: user.userId,
    requestId,
  })

  return projectQuoteForActor(issued.quote, user)
}

export async function acceptQuoteOffer(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
  quoteId: string,
  input: {
    readonly versionId: string
    readonly idempotencyKey: string
    readonly requestId: string
  },
): Promise<AcceptQuoteResult> {
  const user = assertSessionAssured(actor)
  const key = input.idempotencyKey.trim()
  if (key.length < 8 || key.length > 160) {
    throw new ValidationError("A valid Idempotency-Key header is required.", {
      idempotencyKey: ["Provide an Idempotency-Key header between 8 and 160 characters."],
    })
  }

  const existing = await repo.getQuoteById(quoteId)
  if (!existing) {
    throw new NotFoundError("Quote request not found.")
  }

  assertCustomerQuoteMutation(user, existing.companyId)

  return repo.acceptQuoteOfferAtomic({
    quoteId,
    companyId: existing.companyId!,
    versionId: input.versionId,
    actorId: user.userId,
    idempotencyKey: key,
    requestHash: hashRequestPayload({ quoteId, versionId: input.versionId }),
    requestId: input.requestId,
  })
}

export async function getDashboardForActor(
  repo: QuotesRepository,
  actor: ActorSessionContext | null,
): Promise<{
  readonly roleView: "customer" | "staff"
  readonly activeCompanyId: string | null
  readonly activeCompanyName: string | null
  readonly metrics: DashboardSummaryData["metrics"]
  readonly recentQuotes: readonly QuoteRequestView[]
}> {
  const user = assertSessionAssured(actor)

  if (isStaffRole(user.staffRole)) {
    const summary = await repo.getDashboardSummary({
      roleView: "staff",
      companyIds:
        user.staffRole === "operations" || user.staffRole === "finance"
          ? user.staffAssignedCompanyIds
          : [],
      activeCompanyId: null,
      includeStaffQueues: user.staffRole === "operations",
    })

    return {
      roleView: summary.roleView,
      activeCompanyId: summary.activeCompanyId,
      activeCompanyName: summary.activeCompanyName,
      metrics: summary.metrics,
      recentQuotes: summary.recentQuotes.map((quote) => projectQuoteForActor(quote, user)),
    }
  }

  const companyId = user.activeCompanyId ?? user.memberships[0]?.companyId ?? null
  const summary = await repo.getDashboardSummary({
    roleView: "customer",
    companyIds: companyId ? [companyId] : [],
    activeCompanyId: companyId,
    includeStaffQueues: false,
  })

  return {
    roleView: summary.roleView,
    activeCompanyId: summary.activeCompanyId,
    activeCompanyName: summary.activeCompanyName,
    metrics: summary.metrics,
    recentQuotes: summary.recentQuotes.map((quote) => projectQuoteForActor(quote, user)),
  }
}
