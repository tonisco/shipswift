import { createHmac } from "node:crypto"

import { describe, expect, it } from "vitest"

import { hasForbiddenSecretKey } from "@/contracts/admin"
import {
  assertConfigAdminActor,
  assertFinanceReportActor,
  assertNonSecretIntegrationMetadata,
  assertOperationsReportActor,
  assertVerifiedStaffTestRecipient,
  buildFinanceReportCsv,
  buildOperationsReportCsv,
  calculateRateRulePreview,
  escapeCsvCell,
  type RateRuleView,
  renderNotificationTemplate,
  sanitizeIntegrationPayload,
  selectEffectiveRateRuleVersion,
  verifyCarrierWebhookSignature,
} from "@/server/modules/admin/domain/admin"
import type { ActorSessionContext } from "@/server/modules/identity/domain/access"

function staffActor(
  staffRole: "operations" | "finance" | "config_admin" | "none",
  twoFactorVerified = true,
): ActorSessionContext {
  return {
    userId: "user-1",
    email: "staff@shipswift.example",
    name: "Staff User",
    emailVerified: true,
    twoFactorEnabled: twoFactorVerified,
    staffRole,
    sessionId: "sess-1",
    sessionTwoFactorVerifiedAt: twoFactorVerified ? new Date() : null,
    deletedAt: null,
    memberships: [],
    staffAssignedCompanyIds: ["company-1"],
    activeCompanyId: null,
  }
}

describe("R6 admin policy and domain logic", () => {
  it("enforces role and mandatory 2FA boundaries across config_admin, operations, and finance", () => {
    expect(() => assertConfigAdminActor(staffActor("config_admin", true))).not.toThrow()
    expect(() => assertConfigAdminActor(staffActor("config_admin", false))).toThrow()
    expect(() => assertConfigAdminActor(staffActor("operations", true))).toThrow()
    expect(() => assertOperationsReportActor(staffActor("operations", true))).not.toThrow()
    expect(() => assertOperationsReportActor(staffActor("finance", true))).toThrow()
    expect(() => assertFinanceReportActor(staffActor("finance", true))).not.toThrow()
    expect(() => assertFinanceReportActor(staffActor("config_admin", true))).toThrow()
    expect(() => assertFinanceReportActor(staffActor("none", false))).toThrow()
  })

  it("selects effective-dated rate rules and calculates minor-unit breakdowns accurately", () => {
    const rule: RateRuleView = {
      id: "rule-1",
      code: "CN-NG-AIR-STD",
      name: "China to Nigeria Standard Air",
      service: "Air freight",
      originZone: "China",
      destinationZone: "Nigeria",
      carrierId: null,
      carrierName: null,
      status: "active",
      activeVersionNumber: 2,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-02-01T00:00:00.000Z"),
      versions: [
        {
          id: "v2",
          rateRuleId: "rule-1",
          versionNumber: 2,
          status: "active",
          currency: "USD",
          baseChargeMinor: 20_000,
          perKgMinor: 600,
          minChargeMinor: 35_000,
          fuelSurchargeBps: 1000,
          estimatedMarginBps: 2000,
          effectiveFrom: new Date("2026-02-01T00:00:00.000Z"),
          effectiveTo: null,
          notes: null,
          createdById: "user-1",
          publishedById: "user-1",
          publishedAt: new Date("2026-02-01T00:00:00.000Z"),
          createdAt: new Date("2026-02-01T00:00:00.000Z"),
        },
        {
          id: "v1",
          rateRuleId: "rule-1",
          versionNumber: 1,
          status: "superseded",
          currency: "USD",
          baseChargeMinor: 15_000,
          perKgMinor: 500,
          minChargeMinor: 25_000,
          fuelSurchargeBps: 500,
          estimatedMarginBps: 1500,
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          effectiveTo: new Date("2026-02-01T00:00:00.000Z"),
          notes: null,
          createdById: "user-1",
          publishedById: "user-1",
          publishedAt: new Date("2026-01-01T00:00:00.000Z"),
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      ],
    }

    const beforeEffective = selectEffectiveRateRuleVersion([rule], {
      service: "Air freight",
      originZone: "china",
      destinationZone: "nigeria",
      asOf: new Date("2026-01-15T00:00:00.000Z"),
    })
    expect(beforeEffective?.version.versionNumber).toBe(1)

    const matched = selectEffectiveRateRuleVersion([rule], {
      service: "Air freight",
      originZone: "China",
      destinationZone: "Nigeria",
      asOf: new Date("2026-03-01T00:00:00.000Z"),
    })
    expect(matched?.version.versionNumber).toBe(2)

    // 100 kg -> 20000 + 60000 = 80000 freight + 10% fuel (8000) = 88000 total; 20% margin = 17600
    const preview = calculateRateRulePreview(matched!.rule, matched!.version, 100)
    expect(preview.totalCustomerMinor).toBe(88_000)
    expect(preview.estimatedMarginMinor).toBe(17_600)
    expect(preview.estimatedCarrierCostMinor).toBe(70_400)

    // Small weight below minChargeMinor -> uses minChargeMinor (35000 + 3500 = 38500)
    const minPreview = calculateRateRulePreview(matched!.rule, matched!.version, 5)
    expect(minPreview.totalCustomerMinor).toBe(38_500)
  })

  it("blocks secret fields and redacts integration event payloads", () => {
    expect(hasForbiddenSecretKey({ apiKey: "live_123" })).toBe(true)
    expect(hasForbiddenSecretKey({ nested: { webhookSecret: "abc" } })).toBe(true)
    expect(hasForbiddenSecretKey({ endpointRegion: "eu-west-1" })).toBe(false)

    expect(() => assertNonSecretIntegrationMetadata({ clientSecret: "oops" })).toThrow()
    const sanitized = sanitizeIntegrationPayload({
      reference: "BK-123",
      apiKey: "secret-val",
      nested: { token: "tok-val", status: "ok" },
    })
    expect(sanitized.reference).toBe("BK-123")
    expect(sanitized.apiKey).toBe("[REDACTED]")
    expect((sanitized.nested as Record<string, unknown>).token).toBe("[REDACTED]")
    expect((sanitized.nested as Record<string, unknown>).status).toBe("ok")
  })

  it("renders templates and enforces active verified staff recipients on tests", () => {
    const rendered = renderNotificationTemplate({
      subjectTemplate: "Booking {{reference}} ready",
      bodyTemplate: "Hi {{name}}, carrier is {{carrier}} ({{missingVar}}).",
      variables: { reference: "BK-999", name: "Jordan\nLee", carrier: "Skybridge" },
    })
    expect(rendered.subject).toBe("Booking BK-999 ready")
    expect(rendered.body).toBe("Hi Jordan Lee, carrier is Skybridge ([missingVar]).")
    expect(rendered.missingVariables).toEqual(["missingVar"])

    expect(() => assertVerifiedStaffTestRecipient(null)).toThrow()
    expect(() =>
      assertVerifiedStaffTestRecipient({
        id: "u1",
        email: "cust@example.com",
        emailVerified: true,
        staffRole: "none",
        deletedAt: null,
      }),
    ).toThrow()
    expect(() =>
      assertVerifiedStaffTestRecipient({
        id: "u2",
        email: "unverified@shipswift.example",
        emailVerified: false,
        staffRole: "operations",
        deletedAt: null,
      }),
    ).toThrow()
    expect(() =>
      assertVerifiedStaffTestRecipient({
        id: "u3",
        email: "ops@shipswift.example",
        emailVerified: true,
        staffRole: "operations",
        deletedAt: null,
      }),
    ).not.toThrow()
  })

  it("verifies carrier HMAC webhook signatures and neutralizes CSV formula injection", () => {
    const rawBody = JSON.stringify({ externalEventId: "evt-1", eventType: "in_transit" })
    const secret = "carrier-test-secret"
    const validSig = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")

    expect(
      verifyCarrierWebhookSignature({
        rawBody,
        signatureHeader: `sha256=${validSig}`,
        secret,
      }),
    ).toBe(true)
    expect(
      verifyCarrierWebhookSignature({
        rawBody,
        signatureHeader: "sha256=deadbeef",
        secret,
      }),
    ).toBe(false)

    expect(escapeCsvCell("=CMD('calc')")).toBe("'=CMD('calc')")
    expect(escapeCsvCell(-2500)).toBe("-2500")

    const opsCsv = buildOperationsReportCsv({
      generatedAt: new Date("2026-04-01T00:00:00.000Z"),
      filters: { from: null, to: null, companyId: null, service: null },
      summary: {
        quoteRequestsTotal: 1,
        quotesIssuedCount: 1,
        avgRequestToOfferHours: 2,
        medianRequestToOfferHours: 2,
        openBookings: [],
        outstandingQuotes: [],
        manualCorrectionRatio: 0,
        shipmentCount: 1,
        rejectedBookingsCount: 0,
        bookingsConfirmedCount: 1,
        avgAcceptanceToConfirmationHours: 1,
        activeShipmentsCount: 1,
        deliveredShipmentsCount: 0,
        shipmentsRequiringManualCorrection: 0,
        openExceptionsCount: 0,
        overdueConfirmationExceptionsCount: 0,
      },
      byService: [],
      shipmentRows: [
        {
          shipmentReference: "SS-12345",
          companyName: "Northstar, Ltd",
          service: "Air freight",
          origin: "Ningbo",
          destination: "Lagos",
          status: "in_transit",
          carrierName: "Skybridge",
          correctionReasons: [],
          manualCorrectionRequired: false,
          openExceptionCount: 0,
          createdAt: new Date("2026-04-01T00:00:00.000Z"),
        },
      ],
    })
    expect(opsCsv).toContain('"Northstar, Ltd"')

    const finCsv = buildFinanceReportCsv({
      generatedAt: new Date("2026-04-01T00:00:00.000Z"),
      filters: { from: null, to: null, companyId: null, service: null },
      summary: {
        totalInvoices: 1,
        openDisputesCount: 0,
        resolvedAdjustedDisputesCount: 0,
        claimsCount: 0,
        refundsSucceededCount: 0,
        currenciesCount: 1,
      },
      byCurrency: [],
      shipmentMarginRows: [
        {
          bookingReference: "BK-123",
          shipmentReference: "SS-123",
          companyName: "Lumen",
          service: "Air freight",
          currency: "USD",
          agreedSellingMinor: 10000,
          estimatedCostMinor: 7500,
          estimatedMarginMinor: 2500,
          actualInvoicedMinor: 10000,
          actualCarrierCostMinor: 7000,
          actualMarginMinor: 3000,
          provisionalReason: null,
          varianceMinor: 500,
        },
      ],
    })
    expect(finCsv).toContain(
      "BK-123,SS-123,Lumen,Air freight,USD,10000,7500,2500,10000,7000,3000,500",
    )
    expect(opsCsv).toContain("metric,value")
    expect(opsCsv).toContain("quote_requests_total,1")
  })

  it("filters effective date window before selecting active rate rule version", () => {
    const rule = {
      id: "rule-1",
      code: "AIR-NGB-LOS",
      name: "Air Freight Ningbo to Lagos",
      service: "Air freight",
      originZone: "CN-NGB",
      destinationZone: "NG-LOS",
      carrierId: "carrier-1",
      carrierName: "Skybridge",
      status: "active",
      activeVersionNumber: 2,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
      versions: [
        {
          id: "v2",
          rateRuleId: "rule-1",
          versionNumber: 2,
          status: "active",
          currency: "USD",
          baseChargeMinor: 20000,
          perKgMinor: 500,
          minChargeMinor: 25000,
          fuelSurchargeBps: 500,
          estimatedMarginBps: 1500,
          effectiveFrom: new Date("2027-01-01T00:00:00Z"),
          effectiveTo: null,
          notes: "Future increase",
          createdById: "user-1",
          publishedById: "user-1",
          publishedAt: new Date("2026-12-01T00:00:00Z"),
          createdAt: new Date("2026-12-01T00:00:00Z"),
        },
        {
          id: "v1",
          rateRuleId: "rule-1",
          versionNumber: 1,
          status: "active",
          currency: "USD",
          baseChargeMinor: 10000,
          perKgMinor: 300,
          minChargeMinor: 15000,
          fuelSurchargeBps: 500,
          estimatedMarginBps: 1500,
          effectiveFrom: new Date("2026-01-01T00:00:00Z"),
          effectiveTo: new Date("2026-12-31T23:59:59Z"),
          notes: "Current year rate",
          createdById: "user-1",
          publishedById: "user-1",
          publishedAt: new Date("2026-01-01T00:00:00Z"),
          createdAt: new Date("2026-01-01T00:00:00Z"),
        },
      ],
    } satisfies RateRuleView

    const selected = selectEffectiveRateRuleVersion([rule], {
      service: "Air freight",
      originZone: "CN-NGB",
      destinationZone: "NG-LOS",
      carrierId: "carrier-1",
      asOf: new Date("2026-06-15T12:00:00Z"),
    })
    expect(selected?.version.versionNumber).toBe(1)
  })
})
