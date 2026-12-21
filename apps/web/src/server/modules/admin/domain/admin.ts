import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

import {
  hasForbiddenSecretKey,
  type RATE_RULE_STATUSES,
  type RATE_RULE_VERSION_STATUSES,
  type REPORT_EXPORT_STATUSES,
  type REPORT_TYPES,
  type SERVICE_AREA_STATUSES,
  type TEMPLATE_VERSION_STATUSES,
} from "../../../../contracts/admin"
import { type ActorSessionContext, assertSessionAssured } from "../../identity/domain/access"
import { AuthorizationError, ConflictError, ValidationError } from "../../identity/domain/errors"

export type RateRuleStatus = (typeof RATE_RULE_STATUSES)[number]
export type RateRuleVersionStatus = (typeof RATE_RULE_VERSION_STATUSES)[number]
export type ServiceAreaStatus = (typeof SERVICE_AREA_STATUSES)[number]
export type NotificationTemplateStatus = "active" | "paused" | "archived"
export type TemplateVersionStatus = (typeof TEMPLATE_VERSION_STATUSES)[number]
export type IntegrationHealthStatus = "healthy" | "degraded" | "unconfigured" | "paused"
export type ReportType = (typeof REPORT_TYPES)[number]
export type ReportExportStatus = (typeof REPORT_EXPORT_STATUSES)[number]

export const ADMIN_EVENT_TYPES = {
  PROCESS_CARRIER_WEBHOOK: "admin.process_carrier_webhook",
  GENERATE_REPORT_EXPORT: "admin.generate_report_export",
  SEND_TEMPLATE_TEST: "admin.send_template_test",
} as const

export interface RateRuleVersionView {
  readonly id: string
  readonly rateRuleId: string
  readonly versionNumber: number
  readonly status: RateRuleVersionStatus
  readonly currency: string
  readonly baseChargeMinor: number
  readonly perKgMinor: number
  readonly minChargeMinor: number
  readonly fuelSurchargeBps: number
  readonly estimatedMarginBps: number
  readonly effectiveFrom: Date
  readonly effectiveTo: Date | null
  readonly notes: string | null
  readonly createdById: string
  readonly publishedById: string | null
  readonly publishedAt: Date | null
  readonly createdAt: Date
}

export interface RateRuleView {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly service: string
  readonly originZone: string
  readonly destinationZone: string
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly status: RateRuleStatus
  readonly activeVersionNumber: number | null
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly versions: readonly RateRuleVersionView[]
}

export interface RatePreviewResult {
  readonly rateRuleId: string
  readonly rateRuleCode: string
  readonly rateRuleName: string
  readonly versionNumber: number
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly service: string
  readonly originZone: string
  readonly destinationZone: string
  readonly currency: string
  readonly chargeableWeightKg: number
  readonly baseChargeMinor: number
  readonly weightChargeMinor: number
  readonly minChargeMinor: number
  readonly fuelSurchargeMinor: number
  readonly totalCustomerMinor: number
  readonly estimatedCarrierCostMinor: number
  readonly estimatedMarginMinor: number
  readonly estimatedMarginBps: number
  readonly effectiveFrom: Date
  readonly effectiveTo: Date | null
}

export interface ServiceAreaView {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly originCountry: string
  readonly originCity: string | null
  readonly destinationCountry: string
  readonly destinationCity: string | null
  readonly service: string
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly leadTimeMinDays: number
  readonly leadTimeMaxDays: number
  readonly status: ServiceAreaStatus
  readonly notes: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface NotificationTemplateVersionView {
  readonly id: string
  readonly templateId: string
  readonly versionNumber: number
  readonly status: TemplateVersionStatus
  readonly subjectTemplate: string
  readonly bodyTemplate: string
  readonly variables: readonly string[]
  readonly changeNote: string | null
  readonly createdById: string
  readonly publishedById: string | null
  readonly publishedAt: Date | null
  readonly createdAt: Date
}

export interface NotificationTemplateView {
  readonly id: string
  readonly templateKey: string
  readonly name: string
  readonly channel: "in_app" | "email"
  readonly description: string | null
  readonly status: NotificationTemplateStatus
  readonly activeVersionNumber: number
  readonly updatedAt: Date
  readonly createdAt: Date
  readonly versions: readonly NotificationTemplateVersionView[]
}

export interface IntegrationConnectionView {
  readonly id: string
  readonly providerKey: string
  readonly name: string
  readonly category: string
  readonly healthStatus: IntegrationHealthStatus
  readonly configured: boolean
  readonly endpointSummary: string | null
  readonly lastCheckedAt: Date | null
  readonly lastEventAt: Date | null
  readonly lastErrorSummary: string | null
  readonly metadata: Readonly<Record<string, unknown>>
  readonly openFailureCount: number
}

export interface SanitizedIntegrationEventView {
  readonly id: string
  readonly source: "outbox" | "webhook"
  readonly providerKey: string
  readonly eventType: string
  readonly aggregateType: string | null
  readonly aggregateId: string | null
  readonly status: string
  readonly attempts: number
  readonly failedAttempts: number
  readonly lastError: string | null
  readonly retryable: boolean
  readonly occurredAt: Date
  readonly processedAt: Date | null
  readonly payloadSummary: Readonly<Record<string, unknown>>
}

export interface OperationsReportData {
  readonly generatedAt: Date
  readonly filters: {
    readonly from: string | null
    readonly to: string | null
    readonly companyId: string | null
    readonly service: string | null
  }
  readonly summary: {
    readonly quoteRequestsTotal: number
    readonly quotesIssuedCount: number
    readonly medianRequestToOfferHours: number | null
    readonly openBookings: readonly { reference: string; ageHours: number }[]
    readonly outstandingQuotes: readonly { reference: string; ageHours: number }[]
    readonly rejectedBookingsCount: number
    readonly manualCorrectionRatio: number | null
    readonly shipmentCount: number
    readonly avgRequestToOfferHours: number | null
    readonly bookingsConfirmedCount: number
    readonly avgAcceptanceToConfirmationHours: number | null
    readonly activeShipmentsCount: number
    readonly deliveredShipmentsCount: number
    readonly shipmentsRequiringManualCorrection: number
    readonly openExceptionsCount: number
    readonly overdueConfirmationExceptionsCount: number
  }
  readonly byService: readonly {
    readonly service: string
    readonly quoteRequests: number
    readonly bookings: number
    readonly shipments: number
    readonly delivered: number
    readonly manualCorrections: number
  }[]
  readonly shipmentRows: readonly {
    readonly shipmentReference: string
    readonly companyName: string
    readonly service: string
    readonly origin: string
    readonly destination: string
    readonly status: string
    readonly carrierName: string | null
    readonly correctionReasons: readonly string[]
    readonly manualCorrectionRequired: boolean
    readonly openExceptionCount: number
    readonly createdAt: Date
  }[]
}

export interface FinanceReportCurrencySummary {
  readonly currency: string
  readonly provisionalCount: number
  readonly invoiceCount: number
  readonly totalInvoicedMinor: number
  readonly totalCreditedMinor: number
  readonly netInvoicedMinor: number
  readonly totalSettledMinor: number
  readonly totalRefundedMinor: number
  readonly outstandingMinor: number
  readonly estimatedMarginMinor: number
  readonly actualMarginMinor: number
}

export interface FinanceReportData {
  readonly generatedAt: Date
  readonly filters: {
    readonly from: string | null
    readonly to: string | null
    readonly companyId: string | null
    readonly service: string | null
  }
  readonly summary: {
    readonly totalInvoices: number
    readonly openDisputesCount: number
    readonly resolvedAdjustedDisputesCount: number
    readonly claimsCount: number
    readonly refundsSucceededCount: number
    readonly currenciesCount: number
  }
  readonly byCurrency: readonly FinanceReportCurrencySummary[]
  readonly shipmentMarginRows: readonly {
    readonly bookingReference: string
    readonly shipmentReference: string | null
    readonly companyName: string
    readonly service: string
    readonly currency: string
    readonly agreedSellingMinor: number
    readonly estimatedCostMinor: number
    readonly estimatedMarginMinor: number
    readonly actualInvoicedMinor: number
    readonly actualCarrierCostMinor: number
    readonly provisionalReason: string | null
    readonly actualMarginMinor: number | null
    readonly varianceMinor: number | null
  }[]
}

export interface ReportExportView {
  readonly id: string
  readonly reference: string
  readonly reportType: ReportType
  readonly format: string
  readonly status: ReportExportStatus
  readonly companyId: string | null
  readonly filters: Readonly<Record<string, unknown>>
  readonly fileName: string | null
  readonly byteSize: number | null
  readonly rowCount: number | null
  readonly errorMessage: string | null
  readonly expiresAt: Date
  readonly completedAt: Date | null
  readonly createdAt: Date
  readonly downloadPath: string | null
}

const SECRET_FIELD_REGEX =
  /(secret|password|passwd|token|api[-_]?key|private[-_]?key|client[-_]?secret|webhook[-_]?hash|access[-_]?key|credential|auth[-_]?header|authorization|signature)/i

export function generateAdminReference(prefix: "EXP"): string {
  return `${prefix}-${randomBytes(4).toString("hex").toUpperCase()}`
}

export function assertConfigAdminActor(actor: ActorSessionContext | null): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "config_admin") {
    throw new AuthorizationError("Config administrator permission is required.")
  }
  return assured
}

export function assertOperationsReportActor(
  actor: ActorSessionContext | null,
): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations staff permission is required for operations reports.")
  }
  return assured
}

export function assertFinanceReportActor(actor: ActorSessionContext | null): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "finance") {
    throw new AuthorizationError("Finance staff permission is required for finance reports.")
  }
  return assured
}

export function assertReportExportActor(
  actor: ActorSessionContext | null,
  reportType: ReportType,
): ActorSessionContext {
  if (reportType === "operations") {
    return assertOperationsReportActor(actor)
  }
  return assertFinanceReportActor(actor)
}

export function normalizeZone(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase()
}

export function selectEffectiveRateRuleVersion(
  rules: readonly RateRuleView[],
  query: {
    readonly service: string
    readonly originZone: string
    readonly destinationZone: string
    readonly carrierId?: string | null
    readonly asOf: Date
  },
): { readonly rule: RateRuleView; readonly version: RateRuleVersionView } | null {
  const targetOrigin = normalizeZone(query.originZone)
  const targetDest = normalizeZone(query.destinationZone)
  const asOfMs = query.asOf.getTime()

  const candidates = rules
    .filter(
      (rule) =>
        rule.status === "active" &&
        rule.service === query.service &&
        normalizeZone(rule.originZone) === targetOrigin &&
        normalizeZone(rule.destinationZone) === targetDest &&
        (!query.carrierId || rule.carrierId === query.carrierId || rule.carrierId === null),
    )
    .sort((a, b) => {
      const aCarrierMatch = query.carrierId && a.carrierId === query.carrierId ? 0 : 1
      const bCarrierMatch = query.carrierId && b.carrierId === query.carrierId ? 0 : 1
      if (aCarrierMatch !== bCarrierMatch) return aCarrierMatch - bCarrierMatch
      return b.updatedAt.getTime() - a.updatedAt.getTime()
    })

  for (const rule of candidates) {
    // Publication order breaks ties. A scheduled version takes over only when
    // its effective window starts. An expired tariff cannot resurrect its predecessor.
    const activeVersion = rule.versions
      .filter(
        (v) =>
          (v.status === "active" || (v.status === "superseded" && v.publishedAt !== null)) &&
          v.effectiveFrom.getTime() <= asOfMs &&
          (!v.effectiveTo || v.effectiveTo.getTime() > asOfMs),
      )
      .sort(
        (a, b) =>
          Number(b.status === "active") - Number(a.status === "active") ||
          (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) ||
          b.versionNumber - a.versionNumber,
      )[0]
    if (activeVersion) {
      return { rule, version: activeVersion }
    }
  }

  return null
}

// Match whole place names. City-specific corridors must not match a different city in the same country.
function matchesPlace(place: string, city: string | null, country: string) {
  const value = normalizeZone(place)
  const nation = normalizeZone(country)
  return city
    ? [normalizeZone(city), normalizeZone(city) + ", " + nation].includes(value)
    : value === nation || value.endsWith(", " + nation)
}

export function matchQuoteRate(
  rules: readonly RateRuleView[],
  areas: readonly ServiceAreaView[],
  quote: {
    service: string
    origin: string
    destination: string
    cargoItems: readonly { grossWeightKg: number }[]
  },
  asOf: Date,
) {
  const eligible = areas.filter(
    (area) =>
      area.service === quote.service &&
      area.status === "active" &&
      matchesPlace(quote.origin, area.originCity, area.originCountry) &&
      matchesPlace(quote.destination, area.destinationCity, area.destinationCountry),
  )
  const matches = rules.flatMap((rule) => {
    const area = eligible.find(
      (a) =>
        (!rule.carrierId || !a.carrierId || a.carrierId === rule.carrierId) &&
        [quote.origin, a.originCountry, a.originCity].some(
          (zone) => zone && normalizeZone(zone) === normalizeZone(rule.originZone),
        ) &&
        [quote.destination, a.destinationCountry, a.destinationCity].some(
          (zone) => zone && normalizeZone(zone) === normalizeZone(rule.destinationZone),
        ),
    )
    if (!area) return []
    const match = selectEffectiveRateRuleVersion([rule], {
      service: quote.service,
      originZone: rule.originZone,
      destinationZone: rule.destinationZone,
      asOf,
    })
    return match ? [match] : []
  })
  // Without an explicit carrier choice, do not guess between competing tariffs.
  if (matches.length !== 1) return null
  const matched = matches[0]!
  const kg = quote.cargoItems.reduce((sum, item) => sum + item.grossWeightKg, 0)
  if (!kg) return null
  const preview = calculateRateRulePreview(matched.rule, matched.version, kg)
  return {
    versionId: matched.version.id,
    code: matched.rule.code,
    versionNumber: matched.version.versionNumber,
    currency: preview.currency,
    amountMinor: preview.totalCustomerMinor,
    estimatedCostMinor: preview.estimatedCarrierCostMinor,
  }
}

export function calculateRateRulePreview(
  rule: Pick<
    RateRuleView,
    | "id"
    | "code"
    | "name"
    | "carrierId"
    | "carrierName"
    | "service"
    | "originZone"
    | "destinationZone"
  >,
  version: RateRuleVersionView,
  chargeableWeightKg: number,
): RatePreviewResult {
  if (!Number.isFinite(chargeableWeightKg) || chargeableWeightKg <= 0) {
    throw new ValidationError("chargeableWeightKg must be greater than zero.")
  }

  const weightChargeMinor = Math.round(chargeableWeightKg * version.perKgMinor)
  const subtotalBeforeMinMinor = version.baseChargeMinor + weightChargeMinor
  const freightChargeMinor = Math.max(version.minChargeMinor, subtotalBeforeMinMinor)
  const fuelSurchargeMinor = Math.round((freightChargeMinor * version.fuelSurchargeBps) / 10_000)
  const totalCustomerMinor = freightChargeMinor + fuelSurchargeMinor
  const estimatedCarrierCostMinor = Math.round(
    (totalCustomerMinor * (10_000 - version.estimatedMarginBps)) / 10_000,
  )
  const estimatedMarginMinor = totalCustomerMinor - estimatedCarrierCostMinor

  return {
    rateRuleId: rule.id,
    rateRuleCode: rule.code,
    rateRuleName: rule.name,
    versionNumber: version.versionNumber,
    carrierId: rule.carrierId,
    carrierName: rule.carrierName,
    service: rule.service,
    originZone: rule.originZone,
    destinationZone: rule.destinationZone,
    currency: version.currency,
    chargeableWeightKg,
    baseChargeMinor: version.baseChargeMinor,
    weightChargeMinor,
    minChargeMinor: version.minChargeMinor,
    fuelSurchargeMinor,
    totalCustomerMinor,
    estimatedCarrierCostMinor,
    estimatedMarginMinor,
    estimatedMarginBps: version.estimatedMarginBps,
    effectiveFrom: version.effectiveFrom,
    effectiveTo: version.effectiveTo,
  }
}

export function assertNonSecretIntegrationMetadata(metadata: Record<string, unknown>): void {
  if (hasForbiddenSecretKey(metadata)) {
    throw new ValidationError(
      "Credentials, API keys, tokens, and secrets cannot be stored in integration configuration.",
    )
  }
}

export function sanitizeIntegrationPayload(value: unknown, depth = 0): Record<string, unknown> {
  if (depth > 4 || !value || typeof value !== "object" || Array.isArray(value)) {
    return {}
  }

  const sanitized: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(value)) {
    if (SECRET_FIELD_REGEX.test(key)) {
      sanitized[key] = "[REDACTED]"
    } else if (raw === null || typeof raw === "number" || typeof raw === "boolean") {
      sanitized[key] = raw
    } else if (typeof raw === "string") {
      sanitized[key] = raw.length > 180 ? `${raw.slice(0, 177)}...` : raw
    } else if (Array.isArray(raw)) {
      sanitized[key] = `[array(${raw.length})]`
    } else if (typeof raw === "object") {
      sanitized[key] = sanitizeIntegrationPayload(raw, depth + 1)
    }
  }
  return sanitized
}

export function renderNotificationTemplate(input: {
  readonly subjectTemplate: string
  readonly bodyTemplate: string
  readonly variables: Readonly<Record<string, string | number | boolean>>
}): {
  readonly subject: string
  readonly body: string
  readonly usedVariables: readonly string[]
  readonly missingVariables: readonly string[]
} {
  const used = new Set<string>()
  const missing = new Set<string>()

  const replacePlaceholders = (template: string) =>
    template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
      used.add(key)
      if (!Object.prototype.hasOwnProperty.call(input.variables, key)) {
        missing.add(key)
        return `[${key}]`
      }
      return String(input.variables[key]).replace(/[\r\n]+/g, " ")
    })

  return {
    subject: replacePlaceholders(input.subjectTemplate),
    body: replacePlaceholders(input.bodyTemplate),
    usedVariables: [...used],
    missingVariables: [...missing],
  }
}

export function assertVerifiedStaffTestRecipient(
  recipient: {
    readonly id: string
    readonly email: string
    readonly emailVerified: boolean
    readonly staffRole: string
    readonly deletedAt: Date | null
  } | null,
): asserts recipient is {
  readonly id: string
  readonly email: string
  readonly emailVerified: true
  readonly staffRole: string
  readonly deletedAt: null
} {
  if (!recipient || recipient.deletedAt !== null) {
    throw new ValidationError(
      "Template test sends are restricted to active, verified ShipSwift staff email addresses.",
      { recipientEmail: ["Must belong to an active ShipSwift staff account."] },
    )
  }
  if (recipient.staffRole === "none") {
    throw new AuthorizationError(
      "Template test sends cannot target customer or non-staff email addresses.",
      "staff_test_recipient_forbidden",
    )
  }
  if (!recipient.emailVerified) {
    throw new ConflictError(
      "Staff test recipient email address must be verified before sending test notifications.",
      "staff_recipient_unverified",
    )
  }
}

export function verifyCarrierWebhookSignature(input: {
  readonly rawBody: string
  readonly signatureHeader: string | null
  readonly secret: string | undefined
}): boolean {
  if (!input.secret || !input.signatureHeader) {
    return false
  }
  const normalizedHeader = input.signatureHeader.trim().replace(/^sha256=/i, "")
  const expected = createHmac("sha256", input.secret).update(input.rawBody, "utf8").digest("hex")
  const providedBuf = Buffer.from(normalizedHeader, "utf8")
  const expectedBuf = Buffer.from(expected, "utf8")
  return providedBuf.length === expectedBuf.length && timingSafeEqual(providedBuf, expectedBuf)
}

export function parseReportDateBounds(input: { readonly from?: string; readonly to?: string }): {
  readonly fromDate: Date | null
  readonly toDate: Date | null
} {
  let fromDate: Date | null = null
  let toDate: Date | null = null

  if (input.from) {
    const parsed = new Date(input.from.includes("T") ? input.from : `${input.from}T00:00:00.000Z`)
    if (Number.isNaN(parsed.getTime())) {
      throw new ValidationError("Invalid 'from' report date filter.")
    }
    fromDate = parsed
  }

  if (input.to) {
    const parsed = new Date(input.to.includes("T") ? input.to : `${input.to}T23:59:59.999Z`)
    if (Number.isNaN(parsed.getTime())) {
      throw new ValidationError("Invalid 'to' report date filter.")
    }
    toDate = parsed
  }

  if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
    throw new ValidationError("Report 'from' date must be on or before 'to' date.")
  }

  return { fromDate, toDate }
}

export function roundHours(totalMs: number, count: number): number | null {
  if (count <= 0) return null
  return Math.round((totalMs / count / 3_600_000) * 100) / 100
}

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value)
  const isNegativeNumeric = /^-\d+(\.\d+)?$/.test(raw)
  const neutralized = !isNegativeNumeric && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`
  }
  return neutralized
}

export function buildOperationsReportCsv(report: OperationsReportData): string {
  const summaryRows = [
    ["metric", "value"],
    ["quote_requests_total", report.summary.quoteRequestsTotal],
    ["quotes_issued_count", report.summary.quotesIssuedCount],
    ["avg_request_to_offer_hours", report.summary.avgRequestToOfferHours ?? ""],
    ["median_request_to_offer_hours", report.summary.medianRequestToOfferHours ?? ""],
    ["bookings_confirmed_count", report.summary.bookingsConfirmedCount],
    ["rejected_bookings_count", report.summary.rejectedBookingsCount],
    ["avg_acceptance_to_confirmation_hours", report.summary.avgAcceptanceToConfirmationHours ?? ""],
    ["shipment_count", report.summary.shipmentCount],
    ["active_shipments_count", report.summary.activeShipmentsCount],
    ["delivered_shipments_count", report.summary.deliveredShipmentsCount],
    ["shipments_requiring_manual_correction", report.summary.shipmentsRequiringManualCorrection],
    ["open_exceptions_count", report.summary.openExceptionsCount],
    ["overdue_confirmation_exceptions_count", report.summary.overdueConfirmationExceptionsCount],
  ].map((row) => row.map(escapeCsvCell).join(","))

  const headers = [
    "shipment_reference",
    "company",
    "service",
    "origin",
    "destination",
    "status",
    "carrier",
    "manual_correction_required",
    "correction_reasons",
    "open_exceptions",
    "created_at",
  ]

  const lines = [
    ...summaryRows,
    "",
    headers.join(","),
    ...report.shipmentRows.map((row) =>
      [
        row.shipmentReference,
        row.companyName,
        row.service,
        row.origin,
        row.destination,
        row.status,
        row.carrierName ?? "",
        row.manualCorrectionRequired ? "yes" : "no",
        row.correctionReasons.join(" / "),
        row.openExceptionCount,
        row.createdAt.toISOString(),
      ]
        .map(escapeCsvCell)
        .join(","),
    ),
  ]

  return `${lines.join("\n")}\n`
}

export function buildFinanceReportCsv(report: FinanceReportData): string {
  const headers = [
    "booking_reference",
    "shipment_reference",
    "company",
    "service",
    "currency",
    "agreed_selling_minor",
    "estimated_cost_minor",
    "estimated_margin_minor",
    "actual_invoiced_minor",
    "actual_carrier_cost_minor",
    "actual_margin_minor",
    "variance_minor",
    "provisional_reason",
  ]

  const lines = [
    headers.join(","),
    ...report.shipmentMarginRows.map((row) =>
      [
        row.bookingReference,
        row.shipmentReference ?? "",
        row.companyName,
        row.service,
        row.currency,
        row.agreedSellingMinor,
        row.estimatedCostMinor,
        row.estimatedMarginMinor,
        row.actualInvoicedMinor,
        row.actualCarrierCostMinor,
        row.actualMarginMinor,
        row.varianceMinor,
        row.provisionalReason,
      ]
        .map(escapeCsvCell)
        .join(","),
    ),
  ]

  return `${lines.join("\n")}\n`
}
