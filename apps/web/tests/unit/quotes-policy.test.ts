import { describe, expect, it } from "vitest"

import type { ActorSessionContext } from "@/server/modules/identity/domain/access"
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
} from "@/server/modules/identity/domain/errors"
import {
  assertFinanceLossApproval,
  assertOperationsQuotePricing,
  assertQuoteAcceptable,
  assertQuoteEditableByCustomer,
  assertQuoteVersionEditable,
  assertRouteDistinct,
  assertVersionCreatable,
  assertVersionIssuable,
  computeVersionTotals,
  isLossMakingVersion,
  projectQuoteForActor,
  type QuoteRequestInternal,
} from "@/server/modules/quotes/domain/quote"

function makeActor(overrides: Partial<ActorSessionContext> = {}): ActorSessionContext {
  return {
    userId: "user-1",
    email: "user@example.com",
    name: "Test User",
    emailVerified: true,
    staffRole: "none",
    twoFactorEnabled: false,
    sessionId: "sess-1",
    sessionTwoFactorVerifiedAt: null,
    deletedAt: null,
    activeCompanyId: "company-1",
    memberships: [
      {
        membershipId: "mem-1",
        companyId: "company-1",
        companyName: "Northstar Home",
        role: "customer_admin",
        status: "active",
      },
    ],
    staffAssignedCompanyIds: [],
    ...overrides,
  }
}

function makeQuoteInternal(): QuoteRequestInternal {
  const now = new Date("2026-12-09T09:00:00.000Z")
  return {
    id: "quote-1",
    reference: "QT-2026-TEST01",
    companyId: "company-1",
    companyName: "Northstar Home",
    createdById: "user-1",
    guestName: null,
    guestEmail: null,
    guestCompanyName: null,
    origin: "Felixstowe, UK",
    destination: "Rotterdam, NL",
    service: "Ocean freight",
    preferredDate: null,
    status: "quoted",
    submittedAt: now,
    acceptedAt: null,
    createdAt: now,
    updatedAt: now,
    cargoItems: [
      {
        id: "cargo-1",
        goodsDescription: "Homeware pallets",
        packageCount: 10,
        grossWeightKg: 1200,
        weightUnit: "kg",
        lengthCm: 120,
        widthCm: 100,
        heightCm: 110,
        dimensionUnit: "cm",
      },
    ],
    routeLegs: [
      {
        id: "leg-1",
        sequence: 1,
        origin: "Felixstowe, UK",
        destination: "Rotterdam, NL",
        service: "Ocean freight",
        notes: null,
      },
    ],
    versions: [
      {
        id: "ver-2",
        quoteRequestId: "quote-1",
        versionNumber: 2,
        status: "draft",
        currency: "GBP",
        totalAmountMinor: 195000,
        estimatedCarrierCostMinor: 150000,
        customerNote: "Draft terms",
        internalNote: "Secret carrier quote ref #99",
        validUntil: new Date(Date.now() + 86_400_000),
        issuedAt: null,
        supersededAt: null,
        createdById: "user-ops",
        lossApprovalStatus: "not_required",
        lossApprovalReason: null,
        lossApprovedById: null,
        lossApprovedAt: null,
        createdAt: now,
        chargeLines: [
          {
            id: "line-2",
            sortOrder: 0,
            label: "Sea freight",
            category: "freight",
            amountMinor: 195000,
            estimatedCostMinor: 150000,
          },
        ],
      },
      {
        id: "ver-1",
        quoteRequestId: "quote-1",
        versionNumber: 1,
        status: "issued",
        currency: "GBP",
        totalAmountMinor: 184000,
        estimatedCarrierCostMinor: 142000,
        customerNote: "Includes port handling.",
        internalNote: "Carrier margin target 22%",
        validUntil: new Date(Date.now() + 86_400_000),
        issuedAt: now,
        supersededAt: null,
        createdById: "user-ops",
        lossApprovalStatus: "not_required",
        lossApprovalReason: null,
        lossApprovedById: null,
        lossApprovedAt: null,
        createdAt: now,
        chargeLines: [
          {
            id: "line-1",
            sortOrder: 0,
            label: "Ocean haulage",
            category: "freight",
            amountMinor: 184000,
            estimatedCostMinor: 142000,
          },
        ],
      },
    ],
    booking: null,
  }
}

describe("R2 quotes domain policy invariants", () => {
  it("computes selling and internal carrier cost totals and enforces positive lines", () => {
    expect(
      computeVersionTotals([
        { amountMinor: 120_000, estimatedCostMinor: 90_000 },
        { amountMinor: 25_000, estimatedCostMinor: 15_000 },
      ]),
    ).toEqual({
      totalAmountMinor: 145_000,
      estimatedCarrierCostMinor: 105_000,
    })

    expect(() => computeVersionTotals([])).toThrow(ValidationError)
    expect(() => computeVersionTotals([{ amountMinor: -10, estimatedCostMinor: 0 }])).toThrow(
      ValidationError,
    )
  })

  it("enforces distinct route origin and destination", () => {
    expect(() => assertRouteDistinct("London", "london")).toThrow(ValidationError)
    expect(() => assertRouteDistinct("London", "Rotterdam")).not.toThrow()
  })

  it("locks submitted quotes and issued versions from in-place mutation", () => {
    expect(() => assertQuoteEditableByCustomer("draft")).not.toThrow()
    expect(() => assertQuoteEditableByCustomer("submitted")).toThrow(ConflictError)
    expect(() => assertQuoteVersionEditable("draft")).not.toThrow()
    expect(() => assertQuoteVersionEditable("issued")).toThrow(ConflictError)
    expect(() => assertQuoteVersionEditable("superseded")).toThrow(ConflictError)
  })

  it("blocks operations pricing and issuing on unsubmitted drafts or closed quotes", () => {
    const now = new Date("2026-12-09T10:00:00.000Z")
    const future = new Date("2026-12-15T10:00:00.000Z")
    const past = new Date("2026-12-08T10:00:00.000Z")

    expect(() => assertVersionCreatable("draft")).toThrow(ConflictError)
    expect(() => assertVersionCreatable("expired")).toThrow(ConflictError)
    expect(() => assertVersionCreatable("submitted")).not.toThrow()

    expect(() =>
      assertVersionIssuable({
        quoteStatus: "draft",
        versionStatus: "draft",
        totalAmountMinor: 1000,
        validUntil: future,
        now,
      }),
    ).toThrow(ConflictError)

    expect(() =>
      assertVersionIssuable({
        quoteStatus: "accepted",
        versionStatus: "draft",
        totalAmountMinor: 1000,
        validUntil: future,
        now,
      }),
    ).toThrow(ConflictError)

    expect(() =>
      assertVersionIssuable({
        quoteStatus: "in_review",
        versionStatus: "draft",
        totalAmountMinor: 0,
        validUntil: future,
        now,
      }),
    ).toThrow(ValidationError)

    expect(() =>
      assertVersionIssuable({
        quoteStatus: "in_review",
        versionStatus: "draft",
        totalAmountMinor: 1000,
        validUntil: past,
        now,
      }),
    ).toThrow(ValidationError)

    expect(() =>
      assertVersionIssuable({
        quoteStatus: "in_review",
        versionStatus: "draft",
        totalAmountMinor: 1000,
        validUntil: future,
        now,
      }),
    ).not.toThrow()
  })

  it("allows only current valid issued offers to be accepted", () => {
    const now = new Date("2026-12-09T10:00:00.000Z")
    const future = new Date("2026-12-15T10:00:00.000Z")
    const past = new Date("2026-12-08T10:00:00.000Z")

    expect(() =>
      assertQuoteAcceptable({
        quoteStatus: "quoted",
        versionStatus: "issued",
        validUntil: future,
        now,
      }),
    ).not.toThrow()

    expect(() =>
      assertQuoteAcceptable({
        quoteStatus: "quoted",
        versionStatus: "issued",
        validUntil: past,
        now,
      }),
    ).toThrow(ConflictError)

    expect(() =>
      assertQuoteAcceptable({
        quoteStatus: "quoted",
        versionStatus: "superseded",
        validUntil: future,
        now,
      }),
    ).toThrow(ConflictError)
  })

  it("redacts draft versions, carrier costs, and staff notes for customers and non-commercial staff", () => {
    const internalQuote = makeQuoteInternal()

    const customerProjection = projectQuoteForActor(internalQuote, makeActor())
    expect(customerProjection.versions).toHaveLength(1)
    expect(customerProjection.versions[0]?.id).toBe("ver-1")
    expect(customerProjection.versions[0]?.estimatedCarrierCostMinor).toBeUndefined()
    expect(customerProjection.versions[0]?.internalNote).toBeUndefined()
    expect(customerProjection.versions[0]?.chargeLines[0]?.estimatedCostMinor).toBeUndefined()

    const configAdminProjection = projectQuoteForActor(
      internalQuote,
      makeActor({
        staffRole: "config_admin",
        memberships: [],
        staffAssignedCompanyIds: ["company-1"],
        twoFactorEnabled: true,
        sessionTwoFactorVerifiedAt: new Date(),
      }),
    )
    expect(configAdminProjection.versions).toHaveLength(1)
    expect(configAdminProjection.versions[0]?.estimatedCarrierCostMinor).toBeUndefined()
    expect(configAdminProjection.versions[0]?.internalNote).toBeUndefined()

    const operationsProjection = projectQuoteForActor(
      internalQuote,
      makeActor({
        staffRole: "operations",
        memberships: [],
        staffAssignedCompanyIds: ["company-1"],
        twoFactorEnabled: true,
        sessionTwoFactorVerifiedAt: new Date(),
      }),
    )
    expect(operationsProjection.versions).toHaveLength(2)
    expect(operationsProjection.versions[1]?.estimatedCarrierCostMinor).toBe(142000)
    expect(operationsProjection.versions[1]?.internalNote).toBe("Carrier margin target 22%")
    expect(operationsProjection.versions[1]?.chargeLines[0]?.estimatedCostMinor).toBe(142000)
  })

  it("requires assured 2FA and company assignment for operations pricing", () => {
    expect(() =>
      assertOperationsQuotePricing(
        makeActor({
          staffRole: "operations",
          memberships: [],
          staffAssignedCompanyIds: ["company-1"],
          twoFactorEnabled: false,
          sessionTwoFactorVerifiedAt: null,
        }),
        "company-1",
      ),
    ).toThrow(AuthorizationError)

    expect(() =>
      assertOperationsQuotePricing(
        makeActor({
          staffRole: "operations",
          memberships: [],
          staffAssignedCompanyIds: ["company-other"],
          twoFactorEnabled: true,
          sessionTwoFactorVerifiedAt: new Date(),
        }),
        "company-1",
      ),
    ).toThrow(AuthorizationError)
  })

  it("enforces independent finance approval before issuing a loss-making quote version", () => {
    const now = new Date("2026-12-10T10:00:00.000Z")
    const future = new Date("2026-12-15T10:00:00.000Z")

    expect(isLossMakingVersion(100_000, 120_000)).toBe(true)
    expect(isLossMakingVersion(120_000, 100_000)).toBe(false)

    expect(() =>
      assertVersionIssuable({
        quoteStatus: "in_review",
        versionStatus: "draft",
        totalAmountMinor: 100_000,
        estimatedCarrierCostMinor: 120_000,
        lossApprovalStatus: "not_required",
        lossApprovedById: null,
        issuerUserId: "user-ops",
        validUntil: future,
        now,
      }),
    ).toThrow(ConflictError)

    expect(() =>
      assertVersionIssuable({
        quoteStatus: "in_review",
        versionStatus: "draft",
        totalAmountMinor: 100_000,
        estimatedCarrierCostMinor: 120_000,
        lossApprovalStatus: "approved",
        lossApprovedById: "user-ops",
        issuerUserId: "user-ops",
        validUntil: future,
        now,
      }),
    ).toThrow(ConflictError)

    expect(() =>
      assertVersionIssuable({
        quoteStatus: "in_review",
        versionStatus: "draft",
        totalAmountMinor: 100_000,
        estimatedCarrierCostMinor: 120_000,
        lossApprovalStatus: "approved",
        lossApprovedById: "user-fin",
        issuerUserId: "user-ops",
        validUntil: future,
        now,
      }),
    ).not.toThrow()

    // Author cannot self-approve even if also assigned finance role.
    expect(() =>
      assertFinanceLossApproval(
        makeActor({
          userId: "user-ops",
          staffRole: "finance",
          memberships: [],
          staffAssignedCompanyIds: ["company-1"],
          twoFactorEnabled: true,
          sessionTwoFactorVerifiedAt: new Date(),
        }),
        "company-1",
        "user-ops",
      ),
    ).toThrow(AuthorizationError)

    expect(() =>
      assertFinanceLossApproval(
        makeActor({
          userId: "user-fin",
          staffRole: "finance",
          memberships: [],
          staffAssignedCompanyIds: ["company-1"],
          twoFactorEnabled: true,
          sessionTwoFactorVerifiedAt: new Date(),
        }),
        "company-1",
        "user-ops",
      ),
    ).not.toThrow()
  })
})
