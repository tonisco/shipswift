import { describe, expect, it } from "vitest"

import {
  decideClaimSchema,
  MANUAL_SETTLEMENT_METHODS,
  recordSettlementSchema,
} from "@/contracts/billing"
import {
  formatMinorAmount,
  getCurrencyMinorDigits,
  minorToMajorInput,
  parseMajorInputToMinor,
} from "@/contracts/money"
import {
  assertDistinctFinanceApprover,
  assertInvoiceDraftEditable,
  assertInvoiceIssuable,
  assertSettlementAllowed,
  assertValidLossPolicyPercent,
  calculateClaimLossShare,
  claimAcceptanceDate,
  type ClaimInternal,
  computeInvoiceAmounts,
  evaluateClaimIntakeEligibility,
  hasCustomerBillingScopeAccess,
  type InvoiceInternal,
  projectClaimForActor,
  projectInvoiceForActor,
} from "@/server/modules/billing/domain/billing"
import type {
  CommunicationsRepository,
  EmailSender,
} from "@/server/modules/communications/application/ports"
import { processBillingAndDocumentOutboxEvent } from "@/server/modules/communications/application/use-cases"
import type { ActorSessionContext } from "@/server/modules/identity/domain/access"
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
} from "@/server/modules/identity/domain/errors"
import {
  projectSupportTicketForActor,
  type SupportTicketInternal,
} from "@/server/modules/support/domain/support"

function makeActor(overrides: Partial<ActorSessionContext> = {}): ActorSessionContext {
  return {
    userId: "user-cust-1",
    email: "cust@example.com",
    name: "Customer User",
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
        companyName: "Northstar",
        role: "customer_admin",
        status: "active",
      },
    ],
    staffAssignedCompanyIds: [],
    ...overrides,
  }
}

function makeInvoice(overrides: Partial<InvoiceInternal> = {}): InvoiceInternal {
  const now = new Date("2026-12-13T10:00:00Z")
  return {
    id: "inv-1",
    issuingEntity: "ShipSwift",
    invoiceNumber: "INV-1001",
    companyId: "company-1",
    companyName: "Northstar",
    shipmentId: "ship-1",
    shipmentReference: "SS-1001",
    bookingId: null,
    currency: "USD",
    status: "issued",
    totalMinor: 100_000,
    settledMinor: 25_000,
    creditedMinor: 0,
    estimatedCarrierCostMinor: 80_000,
    actualCarrierCostMinor: 120_000,
    dueDate: now,
    notes: null,
    billingSnapshot: null,
    customerApprovalRequired: false,
    customerApprovedAt: null,
    issuedAt: now,
    activePayerCompanyIds: [],
    lines: [
      {
        id: "line-1",
        invoiceId: "inv-1",
        sortOrder: 0,
        kind: "customer_charge",
        description: "Ocean linehaul",
        quantity: 1,
        unitAmountMinor: 100_000,
        amountMinor: 100_000,
        isCustomerVisible: true,
        evidenceNote: null,
        evidenceDocumentId: null,
        preparedById: "fin-1",
        approvedById: "fin-1",
        approvedAt: now,
        createdAt: now,
      },
      {
        id: "line-2",
        invoiceId: "inv-1",
        sortOrder: 1,
        kind: "carrier_cost",
        description: "Carrier overrun bill",
        quantity: 1,
        unitAmountMinor: 120_000,
        amountMinor: 120_000,
        isCustomerVisible: false,
        evidenceNote: null,
        evidenceDocumentId: null,
        preparedById: "fin-1",
        approvedById: null,
        approvedAt: null,
        createdAt: now,
      },
    ],
    settlements: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

describe("R4 billing & margin policies", () => {
  it("computes customer totals separately from internal carrier costs and negative margins", () => {
    const amounts = computeInvoiceAmounts({
      lines: [
        { kind: "customer_charge", quantity: 1, unitAmountMinor: 100_000, isApproved: true },
        { kind: "surcharge", quantity: 1, unitAmountMinor: 15_000, isApproved: true },
        { kind: "credit", quantity: 1, unitAmountMinor: 15_000, isApproved: true },
        { kind: "carrier_cost", quantity: 1, unitAmountMinor: 120_000, isApproved: true },
      ],
      settledMinor: 25_000,
    })

    expect(amounts.totalMinor).toBe(115_000)
    expect(amounts.creditedMinor).toBe(15_000)
    expect(amounts.remainingBalanceMinor).toBe(75_000)
    expect(amounts.actualCarrierCostMinor).toBe(120_000)

    const finView = projectInvoiceForActor(
      makeInvoice({ totalMinor: 115_000, creditedMinor: 15_000, actualCarrierCostMinor: 120_000 }),
      makeActor({
        userId: "fin-1",
        staffRole: "finance",
        twoFactorEnabled: true,
        sessionTwoFactorVerifiedAt: new Date(),
        memberships: [],
        staffAssignedCompanyIds: ["company-1"],
      }),
    )
    expect(finView.marginMinor).toBe(-20_000)
  })

  it("hides carrier cost lines and internal margin from customers and operations staff", () => {
    const invoice = makeInvoice()
    const customerView = projectInvoiceForActor(invoice, makeActor())
    expect(customerView.marginMinor).toBeUndefined()
    expect(customerView.actualCarrierCostMinor).toBeUndefined()
    expect(customerView.lines.some((l) => l.kind === "carrier_cost")).toBe(false)

    const opsView = projectInvoiceForActor(
      invoice,
      makeActor({
        userId: "ops-1",
        staffRole: "operations",
        twoFactorEnabled: true,
        sessionTwoFactorVerifiedAt: new Date(),
        memberships: [],
        staffAssignedCompanyIds: ["company-1"],
      }),
    )
    expect(opsView.marginMinor).toBeUndefined()
    expect(opsView.lines.some((l) => l.kind === "carrier_cost")).toBe(false)

    const finView = projectInvoiceForActor(
      invoice,
      makeActor({
        userId: "fin-1",
        staffRole: "finance",
        twoFactorEnabled: true,
        sessionTwoFactorVerifiedAt: new Date(),
        memberships: [],
        staffAssignedCompanyIds: ["company-1"],
      }),
    )
    expect(finView.marginMinor).toBe(-20_000)
    expect(finView.lines.some((l) => l.kind === "carrier_cost")).toBe(true)
  })

  it("enforces draft editability, issue rules, and settlement bounds", () => {
    expect(() => assertInvoiceDraftEditable("issued")).toThrow(ConflictError)
    expect(() => assertInvoiceDraftEditable("draft")).not.toThrow()

    expect(() =>
      assertInvoiceIssuable({ status: "draft", totalMinor: 0, hasCustomerLines: false }),
    ).toThrow(ValidationError)

    expect(() =>
      assertSettlementAllowed({
        status: "issued",
        remainingBalanceMinor: 50_000,
        amountMinor: 50_001,
      }),
    ).toThrow(ConflictError)

    expect(() =>
      assertSettlementAllowed({
        status: "partially_paid",
        remainingBalanceMinor: 50_000,
        amountMinor: 25_000,
      }),
    ).not.toThrow()
  })
})

describe("R4 cargo loss-sharing, claims dual-approval, and internal notes", () => {
  it("uses the linked replacement intake even when another declaration passed first", () => {
    const first = {
      cargoInvoiceId: "unrelated",
      inspectedAt: new Date("2026-01-01"),
      outcome: "accepted_at_intake" as const,
    }
    const linked = { ...first, cargoInvoiceId: "linked", inspectedAt: new Date("2026-02-01") }
    expect(claimAcceptanceDate([first], "linked")).toBeNull()
    expect(claimAcceptanceDate([first, linked], "linked")).toEqual(linked.inspectedAt)
    expect(claimAcceptanceDate([linked, first], null)).toEqual(first.inspectedAt)
  })

  it("calculates 20% company share on 1,000 verified net loss as 200", () => {
    const result = calculateClaimLossShare({
      intakeEligibility: "eligible",
      claimedLossMinor: 100_000,
      documentedRecoveryMinor: 0,
      policyPercent: 20,
    })
    expect(result.eligibleNetLossMinor).toBe(100_000)
    expect(result.calculatedCompanyShareMinor).toBe(20_000)

    const withRecovery = calculateClaimLossShare({
      intakeEligibility: "eligible",
      claimedLossMinor: 100_000,
      documentedRecoveryMinor: 20_000,
      policyPercent: 20,
    })
    expect(withRecovery.eligibleNetLossMinor).toBe(80_000)
    expect(withRecovery.calculatedCompanyShareMinor).toBe(16_000)
  })

  it("rejects unconfigured, <=0%, or >100% loss-sharing policies while allowing 100%", () => {
    expect(() =>
      calculateClaimLossShare({
        intakeEligibility: "eligible",
        claimedLossMinor: 100_000,
        documentedRecoveryMinor: 0,
        policyPercent: null,
      }),
    ).toThrow(ConflictError)

    expect(() => assertValidLossPolicyPercent(0)).toThrow(ValidationError)
    expect(() => assertValidLossPolicyPercent(100.01)).toThrow(ValidationError)
    expect(() => assertValidLossPolicyPercent(100)).not.toThrow()
    expect(() => assertValidLossPolicyPercent(20)).not.toThrow()
  })

  it("blocks finance self-approval on claim payout assessments", () => {
    expect(() =>
      assertDistinctFinanceApprover({
        preparedById: "fin-1",
        approverId: "fin-1",
        actionLabel: "claim payout assessment",
      }),
    ).toThrow(ConflictError)

    expect(() =>
      assertDistinctFinanceApprover({
        preparedById: "fin-1",
        approverId: "fin-2",
        actionLabel: "claim payout assessment",
      }),
    ).not.toThrow()
  })

  it("hides internal staff notes from customers on both claims and support tickets", () => {
    const now = new Date("2026-12-13T10:00:00Z")
    const claim: ClaimInternal = {
      id: "clm-1",
      reference: "CLM-1",
      companyId: "company-1",
      companyName: "Northstar",
      shipmentId: "ship-1",
      shipmentReference: "SS-1",
      claimType: "damaged_cargo",
      subject: "Wet cartons",
      description: "Water damage",
      status: "under_review",
      intakeEligibility: "eligible",
      currency: "USD",
      claimedLossMinor: 100_000,
      documentedRecoveryMinor: 0,
      eligibleNetLossMinor: 100_000,
      policyVersionId: null,
      policyPercentage: null,
      calculatedCompanyShareMinor: null,
      assessmentReason: null,
      assessedById: null,
      assessedAt: null,
      decisionReason: null,
      approvedById: null,
      approvedAt: null,
      settledMinor: null,
      settledAt: null,
      settlementReference: null,
      shipmentPartyCompanyIds: [],
      messages: [
        {
          id: "m1",
          claimId: "clm-1",
          authorId: "cust-1",
          authorName: "Customer",
          isInternal: false,
          body: "Customer photo uploaded",
          createdAt: now,
        },
        {
          id: "m2",
          claimId: "clm-1",
          authorId: "fin-1",
          authorName: "Finance",
          isInternal: true,
          body: "Internal reserve check",
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    }

    const custClaim = projectClaimForActor(claim, makeActor())
    expect(custClaim.messages).toHaveLength(1)
    expect(custClaim.messages[0]?.isInternal).toBe(false)

    const ticket: SupportTicketInternal = {
      id: "tkt-1",
      reference: "SUP-1",
      companyId: "company-1",
      companyName: "Northstar",
      companyPrimaryEmail: "ops@northstar.example",
      shipmentId: null,
      shipmentReference: null,
      invoiceId: null,
      invoiceNumber: null,
      subject: "Billing inquiry",
      status: "open",
      assignedStaffId: "ops-1",
      assignedStaffName: "Ops",
      createdById: "user-cust-1",
      createdByName: "Customer",
      createdAt: now,
      updatedAt: now,
      messages: [
        {
          id: "sm1",
          ticketId: "tkt-1",
          authorId: "user-cust-1",
          authorName: "Customer",
          isInternal: false,
          body: "Question about invoice",
          createdAt: now,
        },
        {
          id: "sm2",
          ticketId: "tkt-1",
          authorId: "ops-1",
          authorName: "Ops",
          isInternal: true,
          body: "Internal escalation note",
          createdAt: now,
        },
      ],
    }

    const custTicket = projectSupportTicketForActor(ticket, makeActor())
    expect(custTicket.messages).toHaveLength(1)
    expect(custTicket.messages[0]?.isInternal).toBe(false)

    const staffTicket = projectSupportTicketForActor(
      ticket,
      makeActor({
        userId: "ops-1",
        staffRole: "operations",
        twoFactorEnabled: true,
        sessionTwoFactorVerifiedAt: new Date(),
        memberships: [],
        staffAssignedCompanyIds: ["company-1"],
      }),
    )
    expect(staffTicket.messages).toHaveLength(2)

    expect(() =>
      projectInvoiceForActor(makeInvoice({ companyId: "company-other" }), makeActor()),
    ).toThrow(AuthorizationError)
  })

  it("holds finance-approved surcharges out of invoice totals until customer approval", () => {
    const t0 = new Date("2026-12-13T10:00:00Z")
    const t1 = new Date("2026-12-13T10:05:00Z")
    const pendingCustomer = computeInvoiceAmounts({
      lines: [
        { kind: "customer_charge", quantity: 1, unitAmountMinor: 100_000, isApproved: true },
        {
          kind: "surcharge",
          quantity: 1,
          unitAmountMinor: 15_000,
          isApproved: true,
          approvedAt: t1,
        },
      ],
      settledMinor: 0,
      customerApprovalContext: { customerApprovalRequired: true, customerApprovedAt: null },
    })
    expect(pendingCustomer.totalMinor).toBe(100_000)

    const afterCustomerApproval = computeInvoiceAmounts({
      lines: [
        { kind: "customer_charge", quantity: 1, unitAmountMinor: 100_000, isApproved: true },
        {
          kind: "surcharge",
          quantity: 1,
          unitAmountMinor: 15_000,
          isApproved: true,
          approvedAt: t1,
        },
      ],
      settledMinor: 0,
      customerApprovalContext: { customerApprovalRequired: false, customerApprovedAt: t1 },
    })
    expect(afterCustomerApproval.totalMinor).toBe(115_000)

    // Subsequent pending surcharge holds only the newer surcharge while keeping t0 surcharge
    const secondPending = computeInvoiceAmounts({
      lines: [
        { kind: "customer_charge", quantity: 1, unitAmountMinor: 100_000, isApproved: true },
        {
          kind: "surcharge",
          quantity: 1,
          unitAmountMinor: 10_000,
          isApproved: true,
          approvedAt: t0,
        },
        {
          kind: "surcharge",
          quantity: 1,
          unitAmountMinor: 15_000,
          isApproved: true,
          approvedAt: t1,
        },
      ],
      settledMinor: 0,
      customerApprovalContext: { customerApprovalRequired: true, customerApprovedAt: t0 },
    })
    expect(secondPending.totalMinor).toBe(110_000)
  })

  it("rejects mixed-rejection origin intake and non-cargo claims from cargo loss sharing", () => {
    expect(evaluateClaimIntakeEligibility(["accepted_at_intake", "rejected_at_intake"])).toBe(
      "ineligible_origin_intake",
    )
    expect(
      evaluateClaimIntakeEligibility(["accepted_at_intake"], { uninspectedSubmittedCount: 1 }),
    ).toBe("manual_review")
    expect(evaluateClaimIntakeEligibility(["accepted_at_intake"])).toBe("eligible")

    expect(() =>
      calculateClaimLossShare({
        claimType: "delivery_delay",
        intakeEligibility: "eligible",
        claimedLossMinor: 50_000,
        documentedRecoveryMinor: 0,
        policyPercent: 20,
      }),
    ).toThrow(ConflictError)
  })

  it("formats and parses currency minor units according to ISO currency exponents", () => {
    expect(getCurrencyMinorDigits("JPY")).toBe(0)
    expect(getCurrencyMinorDigits("USD")).toBe(2)
    expect(getCurrencyMinorDigits("KWD")).toBe(3)
    expect(formatMinorAmount("JPY", 1500)).toBe("JPY 1500")
    expect(formatMinorAmount("USD", 1500)).toBe("USD 15.00")
    expect(formatMinorAmount("KWD", 1500)).toBe("KWD 1.500")
    expect(minorToMajorInput("JPY", 1500)).toBe("1500")
    expect(parseMajorInputToMinor("1500", "JPY")).toBe(1500)
    expect(parseMajorInputToMinor("15.50", "USD")).toBe(1550)
    expect(parseMajorInputToMinor("1.500", "KWD")).toBe(1500)
  })

  it("formats billing notification emails using currency minor-unit exponents (JPY=0, KWD=3)", async () => {
    const sent: Array<{ subject: string; text: string }> = []
    const fakeRepo = {
      isEmailSuppressed: async () => false,
      isCategoryOptedOut: async () => false,
      recordEmailDelivery: async (entry: { status: string }) => ({
        status: entry.status,
      }),
    } as unknown as CommunicationsRepository
    const fakeSender: EmailSender = {
      provider: "resend",
      providerAccountId: "resend",
      async send(msg) {
        sent.push({ subject: msg.subject, text: msg.text })
        return {
          provider: "resend",
          providerAccountId: "resend",
          externalMessageId: "ext-1",
          status: "accepted",
        }
      },
    }

    await processBillingAndDocumentOutboxEvent(
      { repo: fakeRepo, emailSender: fakeSender, operationsInboxEmail: "ops@shipswift.example" },
      {
        eventId: "evt-jpy",
        eventType: "billing.notify_invoice_issued",
        payload: {
          invoiceNumber: "INV-JPY-1",
          currency: "JPY",
          totalMinor: 1500,
          customerEmail: "billing@cust.example",
          companyName: "Tokyo Co",
        },
      },
    )
    await processBillingAndDocumentOutboxEvent(
      { repo: fakeRepo, emailSender: fakeSender, operationsInboxEmail: "ops@shipswift.example" },
      {
        eventId: "evt-kwd",
        eventType: "billing.notify_settlement_recorded",
        payload: {
          invoiceNumber: "INV-KWD-1",
          receiptReference: "RCT-KWD-1",
          currency: "KWD",
          amountMinor: 1500,
          remainingBalanceMinor: 500,
          customerEmail: "billing@cust.example",
          companyName: "Kuwait Co",
        },
      },
    )

    expect(sent[0]?.text).toContain("Total: JPY 1500")
    expect(sent[1]?.text).toContain("Amount settled: KWD 1.500")
    expect(sent[1]?.text).toContain("Remaining balance: KWD 0.500")
  })

  it("enforces explicit-payer billing isolation when active payer parties exist on a shipment", () => {
    const shipperOnly = makeActor({
      activeCompanyId: "company-shipper",
      memberships: [
        {
          membershipId: "mem-s",
          companyId: "company-shipper",
          companyName: "Shipper Co",
          role: "customer_admin",
          status: "active",
        },
      ],
    })
    const payerMember = makeActor({
      activeCompanyId: "company-payer",
      memberships: [
        {
          membershipId: "mem-p",
          companyId: "company-payer",
          companyName: "Payer Co",
          role: "customer_member",
          status: "active",
        },
      ],
    })

    // Without explicit payer parties, invoice company member has access
    expect(
      hasCustomerBillingScopeAccess(
        { companyId: "company-shipper", activePayerCompanyIds: [] },
        shipperOnly,
      ),
    ).toBe(true)
    // When shipment specifies an active payer company, non-payer shipper loses billing access
    expect(
      hasCustomerBillingScopeAccess(
        { companyId: "company-shipper", activePayerCompanyIds: ["company-payer"] },
        shipperOnly,
      ),
    ).toBe(false)
    expect(
      hasCustomerBillingScopeAccess(
        { companyId: "company-shipper", activePayerCompanyIds: ["company-payer"] },
        payerMember,
      ),
    ).toBe(true)
  })

  it("rejects online_checkout in manual settlement contracts and requires positive settledMinor", () => {
    expect(MANUAL_SETTLEMENT_METHODS).not.toContain("online_checkout")
    const badSettlement = recordSettlementSchema.safeParse({
      amountMinor: 5000,
      method: "online_checkout",
      externalReference: "ONL-1",
      settledAt: "2026-12-15",
    })
    expect(badSettlement.success).toBe(false)

    const zeroClaimSettle = decideClaimSchema.safeParse({
      action: "settle",
      settlementReference: "CLM-1",
      settledMinor: 0,
    })
    expect(zeroClaimSettle.success).toBe(false)
  })
})
