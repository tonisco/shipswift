import { describe, expect, it } from "vitest"

import {
  assertOriginIntakeAllowed,
  assertReplacementDeliveryAllowed,
  evaluateDeliveryOutcome,
  evaluateIntakeInspection,
  isShipmentDispatchReady,
  projectPublicTracking,
  projectShipmentForActor,
  resolveAuthoritativeExpectedPackages,
  resolveShipmentEventTransition,
  type ShipmentInternal,
} from "@/server/modules/fulfilment/domain/fulfilment"
import type { ActorSessionContext } from "@/server/modules/identity/domain/access"
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
} from "@/server/modules/identity/domain/errors"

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
    activeCompanyId: "company-sender",
    memberships: [
      {
        membershipId: "mem-1",
        companyId: "company-sender",
        companyName: "Sender Co",
        role: "customer_admin",
        status: "active",
      },
    ],
    staffAssignedCompanyIds: [],
    ...overrides,
  }
}

function makeShipment(): ShipmentInternal {
  const now = new Date("2026-12-10T10:00:00Z")
  return {
    id: "ship-1",
    reference: "SS-ABC123DEF0",
    bookingId: "book-1",
    bookingReference: "BK-1001",
    companyId: "company-sender",
    companyName: "Sender Co",
    carrierId: "car-1",
    carrierName: "Bluewater Freight",
    carrierReference: "CAR-900",
    assignedStaffId: "ops-1",
    assignedStaffName: "Jordan Lee",
    status: "in_transit",
    service: "Ocean freight",
    origin: "Lagos, Nigeria",
    destination: "Rotterdam, Netherlands",
    currency: "USD",
    agreedSellingMinor: 185000,
    estimatedCostMinor: 120000,
    estimatedArrivalAt: new Date("2026-12-20T12:00:00Z"),
    nextMilestone: "Destination port arrival",
    collectionAddressSnapshot: {
      companyName: "Sender Co",
      contactName: "Ada",
      streetLine1: "12 Marina Rd",
      city: "Lagos",
      country: "Nigeria",
    },
    deliveryAddressSnapshot: {
      companyName: "Recipient Co",
      contactName: "Bram",
      streetLine1: "40 Harbor Way",
      city: "Rotterdam",
      country: "Netherlands",
    },
    lastMilestoneAt: now,
    deliveredAt: null,
    cancelledAt: null,
    parties: [
      {
        id: "p-1",
        companyId: "company-sender",
        companyName: "Sender Co",
        role: "sender",
        active: true,
      },
      {
        id: "p-2",
        companyId: "company-recipient",
        companyName: "Recipient Co",
        role: "recipient",
        active: true,
      },
      {
        id: "p-3",
        companyId: "company-payer",
        companyName: "Payer Co",
        role: "payer",
        active: true,
      },
      {
        id: "p-4",
        companyId: "company-revoked",
        companyName: "Revoked Recipient",
        role: "recipient",
        active: false,
      },
    ],
    events: [
      {
        id: "ev-1",
        shipmentId: "ship-1",
        status: "in_transit",
        title: "Departed origin port",
        location: "Lagos Port",
        notes: "Vessel departed on schedule.",
        internalNote: "Internal carrier margin note",
        occurredAt: now,
        recordedAt: now,
      },
    ],
    pickups: [
      {
        id: "pu-1",
        reference: "PU-1001",
        shipmentId: "ship-1",
        shipmentReference: "SS-ABC123DEF0",
        companyId: "company-sender",
        scheduledDate: now,
        windowLabel: "09:00–12:00",
        timezone: "Africa/Lagos",
        addressSnapshot: {
          companyName: "Sender Co",
          contactName: "Ada",
          streetLine1: "12 Marina Rd",
          city: "Lagos",
          country: "Nigeria",
        },
        contactName: "Ada",
        contactPhone: "+234000",
        instructions: "Dock 2",
        status: "collected",
        createdAt: now,
        updatedAt: now,
      },
    ],
    delivery: {
      id: "del-1",
      shipmentId: "ship-1",
      companyId: "company-sender",
      receivedByName: "Bram",
      deliveredAt: now,
      timezone: "Europe/Amsterdam",
      condition: "received_in_good_condition",
      expectedPackages: 10,
      observedPackages: 10,
      outcome: "delivered",
      evidenceNotes: "Signed POD",
      evidenceReference: "POD-1001",
      createdAt: now,
    },
    cargoInvoices: [
      {
        id: "ci-1",
        reference: "CI-1001",
        shipmentId: "ship-1",
        bookingId: "book-1",
        bookingReference: "BK-1001",
        companyId: "company-sender",
        declaredCartonCount: 10,
        goodsSummary: "Apparel",
        declaredValueMinor: 500000,
        currency: "USD",
        status: "accepted_at_intake",
        replacesInvoiceId: null,
        replacementBookingId: null,
        replacementBookingReference: null,
        replacementInvoiceId: null,
        submittedAt: now,
        intakeInspection: null,
        createdAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  }
}

describe("R3 fulfilment domain policy", () => {
  it("evaluates origin intake discrepancies and intact loads", () => {
    expect(
      evaluateIntakeInspection({ expectedCartons: 10, observedCartons: 10, condition: "intact" }),
    ).toEqual({ outcome: "accepted_at_intake", blocksDispatch: false })

    expect(
      evaluateIntakeInspection({ expectedCartons: 10, observedCartons: 8, condition: "shortage" }),
    ).toEqual({ outcome: "rejected_at_intake", blocksDispatch: true })

    expect(
      evaluateIntakeInspection({ expectedCartons: 10, observedCartons: 10, condition: "damaged" }),
    ).toEqual({ outcome: "rejected_at_intake", blocksDispatch: true })
  })

  it("withholds delivered status when delivery has shortage or damage", () => {
    expect(
      evaluateDeliveryOutcome({
        expectedPackages: 10,
        observedPackages: 10,
        condition: "received_in_good_condition",
      }),
    ).toEqual({ outcome: "delivered", marksDelivered: true })

    expect(
      evaluateDeliveryOutcome({
        expectedPackages: 10,
        observedPackages: 8,
        condition: "received_in_good_condition",
      }),
    ).toEqual({ outcome: "delivery_exception", marksDelivered: false })

    expect(
      evaluateDeliveryOutcome({
        expectedPackages: 10,
        observedPackages: 10,
        condition: "damage_reported",
      }),
    ).toEqual({ outcome: "delivery_exception", marksDelivered: false })
  })

  it("prevents status regression on delayed milestones and rejects terminal transitions", () => {
    const t2 = new Date("2026-12-10T12:00:00Z")
    const t1 = new Date("2026-12-10T08:00:00Z")

    const delayed = resolveShipmentEventTransition({
      currentStatus: "in_transit",
      nextStatus: "awaiting_pickup",
      occurredAt: t1,
      lastMilestoneAt: t2,
    })
    expect(delayed.effectiveStatus).toBe("in_transit")
    expect(delayed.effectiveLastMilestoneAt).toEqual(t2)

    expect(() =>
      resolveShipmentEventTransition({
        currentStatus: "rejected_at_intake",
        nextStatus: "in_transit",
        occurredAt: t2,
        lastMilestoneAt: t1,
      }),
    ).toThrow(ConflictError)

    expect(() =>
      resolveShipmentEventTransition({
        currentStatus: "in_transit",
        nextStatus: "delivered",
        occurredAt: t2,
        lastMilestoneAt: t1,
      }),
    ).toThrow(ValidationError)
  })

  it("enforces party-scoped field visibility across sender, recipient, payer, and revoked parties", () => {
    const shipment = makeShipment()

    const recipientView = projectShipmentForActor(
      shipment,
      makeActor({
        activeCompanyId: "company-recipient",
        memberships: [
          {
            membershipId: "mem-2",
            companyId: "company-recipient",
            companyName: "Recipient Co",
            role: "customer_member",
            status: "active",
          },
        ],
      }),
    )
    expect(recipientView.delivery?.receivedByName).toBe("Bram")
    expect(recipientView.agreedSellingMinor).toBeUndefined()
    expect(recipientView.estimatedCostMinor).toBeUndefined()
    expect(recipientView.pickups).toHaveLength(0)
    expect(recipientView.cargoInvoices).toHaveLength(0)
    expect(recipientView.events[0]?.internalNote).toBeUndefined()

    const senderView = projectShipmentForActor(shipment, makeActor())
    expect(senderView.pickups).toHaveLength(1)
    expect(senderView.cargoInvoices).toHaveLength(1)
    expect(senderView.delivery).toBeNull()
    expect(senderView.agreedSellingMinor).toBeUndefined()

    const payerView = projectShipmentForActor(
      shipment,
      makeActor({
        activeCompanyId: "company-payer",
        memberships: [
          {
            membershipId: "mem-3",
            companyId: "company-payer",
            companyName: "Payer Co",
            role: "customer_admin",
            status: "active",
          },
        ],
      }),
    )
    expect(payerView.agreedSellingMinor).toBe(185000)
    expect(payerView.estimatedCostMinor).toBeUndefined()

    expect(() =>
      projectShipmentForActor(
        shipment,
        makeActor({
          activeCompanyId: "company-revoked",
          memberships: [
            {
              membershipId: "mem-4",
              companyId: "company-revoked",
              companyName: "Revoked Recipient",
              role: "customer_member",
              status: "active",
            },
          ],
        }),
      ),
    ).toThrow(AuthorizationError)

    expect(() =>
      projectShipmentForActor(
        shipment,
        makeActor({
          activeCompanyId: "company-unrelated",
          memberships: [
            {
              membershipId: "mem-5",
              companyId: "company-unrelated",
              companyName: "Other Co",
              role: "customer_admin",
              status: "active",
            },
          ],
        }),
      ),
    ).toThrow(AuthorizationError)
  })

  it("projects public tracking without PII, company names, pricing, or internal notes", () => {
    const publicView = projectPublicTracking(makeShipment())
    expect(publicView.reference).toBe("SS-ABC123DEF0")
    expect(publicView.milestones).toHaveLength(1)
    expect("companyName" in publicView).toBe(false)
    expect("agreedSellingMinor" in publicView).toBe(false)
    expect("internalNote" in (publicView.milestones[0] ?? {})).toBe(false)
  })

  it("enforces origin-only intake state and authoritative expected delivery count", () => {
    expect(() => assertOriginIntakeAllowed("booked")).not.toThrow()
    expect(() => assertOriginIntakeAllowed("awaiting_pickup")).not.toThrow()
    expect(() => assertOriginIntakeAllowed("delivered")).toThrow(ConflictError)
    expect(() => assertOriginIntakeAllowed("in_transit")).toThrow(ConflictError)
    expect(() => assertOriginIntakeAllowed("rejected_at_intake")).toThrow(ConflictError)

    expect(
      resolveAuthoritativeExpectedPackages({
        acceptedIntakeCartons: 8,
        quoteCargoPackageTotal: 10,
        submittedExpectedPackages: 6,
      }),
    ).toBe(8)
    expect(
      resolveAuthoritativeExpectedPackages({
        acceptedIntakeCartons: null,
        quoteCargoPackageTotal: 12,
        submittedExpectedPackages: 6,
      }),
    ).toBe(12)
    expect(() =>
      resolveAuthoritativeExpectedPackages({
        acceptedIntakeCartons: null,
        quoteCargoPackageTotal: null,
      }),
    ).toThrow(ValidationError)
  })

  it("requires accepted origin intake before replacement dispatch or delivery", () => {
    const t2 = new Date("2026-12-10T12:00:00Z")
    const t1 = new Date("2026-12-10T08:00:00Z")

    expect(() =>
      resolveShipmentEventTransition({
        currentStatus: "booked",
        nextStatus: "in_transit",
        occurredAt: t2,
        lastMilestoneAt: t1,
        requiresAcceptedIntakeBeforeDispatch: true,
        hasAcceptedIntake: false,
      }),
    ).toThrow(ConflictError)

    expect(() =>
      resolveShipmentEventTransition({
        currentStatus: "booked",
        nextStatus: "customs_review",
        occurredAt: t1,
        lastMilestoneAt: t2,
        requiresAcceptedIntakeBeforeDispatch: true,
        hasAcceptedIntake: false,
      }),
    ).toThrow(ConflictError)

    expect(
      resolveShipmentEventTransition({
        currentStatus: "booked",
        nextStatus: "awaiting_pickup",
        occurredAt: t2,
        lastMilestoneAt: t1,
        requiresAcceptedIntakeBeforeDispatch: true,
        hasAcceptedIntake: false,
      }).effectiveStatus,
    ).toBe("awaiting_pickup")

    expect(
      resolveShipmentEventTransition({
        currentStatus: "awaiting_pickup",
        nextStatus: "in_transit",
        occurredAt: t2,
        lastMilestoneAt: t1,
        requiresAcceptedIntakeBeforeDispatch: true,
        hasAcceptedIntake: true,
      }).effectiveStatus,
    ).toBe("in_transit")

    expect(() =>
      assertReplacementDeliveryAllowed({
        isReplacementShipment: true,
        hasAcceptedIntake: false,
      }),
    ).toThrow(ConflictError)
    expect(() =>
      assertReplacementDeliveryAllowed({
        isReplacementShipment: true,
        hasAcceptedIntake: true,
      }),
    ).not.toThrow()
    expect(() =>
      assertReplacementDeliveryAllowed({
        isReplacementShipment: false,
        hasAcceptedIntake: false,
      }),
    ).not.toThrow()

    expect(
      isShipmentDispatchReady({
        isReplacementShipment: true,
        hasAcceptedReplacementIntake: false,
      }),
    ).toBe(false)
    expect(
      isShipmentDispatchReady({
        isReplacementShipment: true,
        hasAcceptedReplacementIntake: true,
      }),
    ).toBe(true)
    expect(
      isShipmentDispatchReady({
        isReplacementShipment: false,
        hasAcceptedReplacementIntake: false,
      }),
    ).toBe(true)
  })

  it("advances shipment status when a delayed historical event has a higher rank without regressing lastMilestoneAt", () => {
    const t2 = new Date("2026-12-10T12:00:00Z")
    const t1 = new Date("2026-12-10T08:00:00Z")

    const delayedHigherRank = resolveShipmentEventTransition({
      currentStatus: "awaiting_pickup",
      nextStatus: "in_transit",
      occurredAt: t1,
      lastMilestoneAt: t2,
    })

    expect(delayedHigherRank.effectiveStatus).toBe("in_transit")
    expect(delayedHigherRank.effectiveLastMilestoneAt).toEqual(t2)
  })
})
