import type { Prisma } from "../../../../generated/prisma/client"
import { getPrismaClient } from "../../../infrastructure/prisma"
import {
  evaluateClaimIntakeEligibility,
  generateBillingReference,
} from "../../billing/domain/billing"
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../identity/domain/errors"
import type {
  ConfirmBookingResult,
  FulfilmentListCursor,
  FulfilmentRepository,
  RecordDeliveryResult,
} from "../application/ports"
import {
  type AddressSnapshot,
  type AddressView,
  assertBookingChangeAllowed,
  assertBookingRejectable,
  assertOriginIntakeAllowed,
  assertReplacementDeliveryAllowed,
  type BookingChangeRequestView,
  type BookingChangeStatus,
  type BookingChangeType,
  type BookingInternal,
  type BookingStatus,
  type CargoInvoiceStatus,
  type CargoInvoiceView,
  type CarrierStatus,
  type CarrierView,
  type DeliveryCondition,
  type DeliveryView,
  evaluateDeliveryOutcome,
  evaluateIntakeInspection,
  type ExceptionItemView,
  type ExceptionStatus,
  type ExceptionType,
  FULFILMENT_EVENT_TYPES,
  generateFulfilmentReference,
  type IntakeCondition,
  isShipmentDispatchReady,
  type NotificationView,
  type PickupStatus,
  type PickupView,
  resolveAuthoritativeExpectedPackages,
  resolveShipmentEventTransition,
  type ShipmentInternal,
  type ShipmentPartyRole,
  type ShipmentStatus,
} from "../domain/fulfilment"
import { detectOverdueCarrierConfirmationsPg } from "./pg-overdue-sweep"

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: createdAt.toISOString(),
      id,
    }),
    "utf8",
  ).toString("base64url")
}

function parseSnapshot(value: unknown): AddressSnapshot | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (
    typeof record.companyName !== "string" ||
    typeof record.contactName !== "string" ||
    typeof record.streetLine1 !== "string" ||
    typeof record.city !== "string" ||
    typeof record.country !== "string"
  ) {
    return null
  }
  return {
    ...(typeof record.label === "string" ? { label: record.label } : {}),
    companyName: record.companyName,
    contactName: record.contactName,
    streetLine1: record.streetLine1,
    city: record.city,
    postalCode: typeof record.postalCode === "string" ? record.postalCode : null,
    country: record.country,
    phone: typeof record.phone === "string" ? record.phone : null,
  }
}

const cargoInvoiceInclude = {
  booking: { select: { reference: true } },
  intakeInspection: true,
  replacementInvoice: {
    select: {
      id: true,
      bookingId: true,
      booking: { select: { reference: true } },
    },
  },
} satisfies Prisma.CargoInvoiceInclude

type CargoInvoiceWithIncludes = Prisma.CargoInvoiceGetPayload<{
  include: typeof cargoInvoiceInclude
}>

function mapCargoInvoice(ci: CargoInvoiceWithIncludes): CargoInvoiceView {
  return {
    id: ci.id,
    reference: ci.reference,
    shipmentId: ci.shipmentId,
    bookingId: ci.bookingId,
    bookingReference: ci.booking.reference,
    companyId: ci.companyId,
    declaredCartonCount: ci.declaredCartonCount,
    goodsSummary: ci.goodsSummary,
    declaredValueMinor: ci.declaredValueMinor,
    currency: ci.currency,
    status: ci.status,
    replacesInvoiceId: ci.replacesInvoiceId,
    replacementBookingId: ci.replacementInvoice?.bookingId ?? null,
    replacementBookingReference: ci.replacementInvoice?.booking.reference ?? null,
    replacementInvoiceId: ci.replacementInvoice?.id ?? null,
    submittedAt: ci.submittedAt,
    intakeInspection: ci.intakeInspection
      ? {
          id: ci.intakeInspection.id,
          cargoInvoiceId: ci.intakeInspection.cargoInvoiceId,
          shipmentId: ci.intakeInspection.shipmentId,
          expectedCartons: ci.intakeInspection.expectedCartons,
          observedCartons: ci.intakeInspection.observedCartons,
          condition: ci.intakeInspection.condition,
          outcome: ci.intakeInspection.outcome,
          reason: ci.intakeInspection.reason,
          evidenceNotes: ci.intakeInspection.evidenceNotes,
          heldCartonsAction: ci.intakeInspection.heldCartonsAction,
          inspectedAt: ci.intakeInspection.inspectedAt,
        }
      : null,
    createdAt: ci.createdAt,
  }
}

const bookingInclude = {
  quoteRequest: { select: { reference: true } },
  company: { select: { name: true } },
  carrier: { select: { name: true } },
  shipment: { select: { id: true, reference: true } },
  replacementBooking: { select: { id: true, reference: true } },
  cargoInvoices: {
    include: cargoInvoiceInclude,
    orderBy: [{ createdAt: "asc" as const }],
  },
} satisfies Prisma.BookingInclude

type BookingWithIncludes = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>

const shipmentInclude = {
  booking: {
    select: {
      reference: true,
      carrierReference: true,
      currency: true,
      agreedSellingMinor: true,
      estimatedCostMinor: true,
    },
  },
  company: { select: { name: true } },
  carrier: { select: { name: true } },
  assignedStaff: { select: { name: true } },
  parties: {
    include: { company: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" }],
  },
  events: {
    orderBy: [{ occurredAt: "asc" }, { recordedAt: "asc" }],
  },
  pickups: {
    orderBy: [{ scheduledDate: "asc" }, { createdAt: "desc" }],
  },
  delivery: true,
  cargoInvoices: {
    include: cargoInvoiceInclude,
    orderBy: [{ createdAt: "asc" }],
  },
} satisfies Prisma.ShipmentInclude

type ShipmentWithIncludes = Prisma.ShipmentGetPayload<{ include: typeof shipmentInclude }>

function mapBooking(row: BookingWithIncludes): BookingInternal {
  return {
    id: row.id,
    reference: row.reference,
    quoteRequestId: row.quoteRequestId,
    quoteReference: row.quoteRequest.reference,
    quoteAcceptanceId: row.quoteAcceptanceId,
    companyId: row.companyId,
    companyName: row.company.name,
    carrierId: row.carrierId,
    carrierName: row.carrier?.name ?? null,
    carrierReference: row.carrierReference,
    status: row.status,
    service: row.service,
    origin: row.origin,
    destination: row.destination,
    currency: row.currency,
    agreedSellingMinor: row.agreedSellingMinor,
    estimatedCostMinor: row.estimatedCostMinor,
    contactName: row.contactName,
    contactEmail: row.contactEmail,
    contactPhone: row.contactPhone,
    collectionAddressSnapshot: parseSnapshot(row.collectionAddressSnapshot),
    deliveryAddressSnapshot: parseSnapshot(row.deliveryAddressSnapshot),
    preferredCollectionDate: row.preferredCollectionDate,
    handlingInstructions: row.handlingInstructions,
    confirmedAt: row.confirmedAt,
    rejectedAt: row.rejectedAt,
    rejectionReason: row.rejectionReason,
    cancelledAt: row.cancelledAt,
    replacesBookingId: row.replacesBookingId,
    replacementBookingId: row.replacementBooking?.id ?? null,
    replacementBookingReference: row.replacementBooking?.reference ?? null,
    shipmentId: row.shipment?.id ?? null,
    shipmentReference: row.shipment?.reference ?? null,
    cargoInvoices: row.cargoInvoices.map(mapCargoInvoice),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapPickup(
  row: Prisma.PickupGetPayload<{ include: { shipment: { select: { reference: true } } } }> & {
    shipment: {
      reference: string
      cargoInvoices?: readonly {
        readonly status: CargoInvoiceStatus
        readonly reference: string
      }[]
    }
  },
): PickupView {
  const latestInvoice = row.shipment.cargoInvoices?.[0] ?? null
  return {
    id: row.id,
    reference: row.reference,
    shipmentId: row.shipmentId,
    shipmentReference: row.shipment.reference,
    companyId: row.companyId,
    scheduledDate: row.scheduledDate,
    windowLabel: row.windowLabel,
    timezone: row.timezone,
    addressSnapshot: parseSnapshot(row.addressSnapshot) ?? {
      companyName: "Customer",
      contactName: row.contactName,
      streetLine1: "Confirmed pickup site",
      city: "-",
      country: "-",
    },
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    instructions: row.instructions,
    status: row.status,
    latestCargoInvoiceStatus: latestInvoice?.status ?? null,
    latestCargoInvoiceReference: latestInvoice?.reference ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapShipment(row: ShipmentWithIncludes): ShipmentInternal {
  return {
    id: row.id,
    reference: row.reference,
    bookingId: row.bookingId,
    bookingReference: row.booking.reference,
    companyId: row.companyId,
    companyName: row.company.name,
    carrierId: row.carrierId,
    carrierName: row.carrier?.name ?? null,
    carrierReference: row.booking.carrierReference,
    assignedStaffId: row.assignedStaffId,
    assignedStaffName: row.assignedStaff?.name ?? null,
    status: row.status,
    service: row.service,
    origin: row.origin,
    destination: row.destination,
    currency: row.booking.currency,
    agreedSellingMinor: row.booking.agreedSellingMinor,
    estimatedCostMinor: row.booking.estimatedCostMinor,
    estimatedArrivalAt: row.estimatedArrivalAt,
    nextMilestone: row.nextMilestone,
    collectionAddressSnapshot: parseSnapshot(row.collectionAddressSnapshot),
    deliveryAddressSnapshot: parseSnapshot(row.deliveryAddressSnapshot),
    lastMilestoneAt: row.lastMilestoneAt,
    deliveredAt: row.deliveredAt,
    cancelledAt: row.cancelledAt,
    parties: row.parties.map((p) => ({
      id: p.id,
      companyId: p.companyId,
      companyName: p.company.name,
      role: p.role,
      active: p.active,
    })),
    events: row.events.map((e) => ({
      id: e.id,
      shipmentId: e.shipmentId,
      status: e.status,
      title: e.title,
      location: e.location,
      notes: e.notes,
      internalNote: e.internalNote,
      occurredAt: e.occurredAt,
      recordedAt: e.recordedAt,
    })),
    pickups: row.pickups.map((p) => ({
      id: p.id,
      reference: p.reference,
      shipmentId: p.shipmentId,
      shipmentReference: row.reference,
      companyId: p.companyId,
      scheduledDate: p.scheduledDate,
      windowLabel: p.windowLabel,
      timezone: p.timezone,
      addressSnapshot: parseSnapshot(p.addressSnapshot) ?? {
        companyName: row.company.name,
        contactName: p.contactName,
        streetLine1: "Confirmed pickup site",
        city: row.origin,
        country: "-",
      },
      contactName: p.contactName,
      contactPhone: p.contactPhone,
      instructions: p.instructions,
      status: p.status,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
    delivery: row.delivery
      ? {
          id: row.delivery.id,
          shipmentId: row.delivery.shipmentId,
          companyId: row.delivery.companyId,
          receivedByName: row.delivery.receivedByName,
          deliveredAt: row.delivery.deliveredAt,
          timezone: row.delivery.timezone,
          condition: row.delivery.condition,
          expectedPackages: row.delivery.expectedPackages,
          observedPackages: row.delivery.observedPackages,
          outcome: row.delivery.outcome,
          evidenceNotes: row.delivery.evidenceNotes,
          evidenceReference: row.delivery.evidenceReference,
          createdAt: row.delivery.createdAt,
        }
      : null,
    cargoInvoices: row.cargoInvoices.map(mapCargoInvoice),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapBookingChange(
  row: Prisma.BookingChangeRequestGetPayload<{
    include: {
      booking: { select: { reference: true } }
      shipment: { select: { reference: true } }
      company: { select: { name: true } }
    }
  }>,
): BookingChangeRequestView {
  return {
    id: row.id,
    reference: row.reference,
    bookingId: row.bookingId,
    bookingReference: row.booking.reference,
    shipmentId: row.shipmentId,
    shipmentReference: row.shipment?.reference ?? null,
    companyId: row.companyId,
    companyName: row.company.name,
    type: row.type,
    status: row.status,
    requestedPickupDate: row.requestedPickupDate,
    requestedDestination: row.requestedDestination,
    reason: row.reason,
    decisionReason: row.decisionReason,
    carrierOutcome: row.carrierOutcome,
    decidedAt: row.decidedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapException(
  row: Prisma.ExceptionItemGetPayload<{
    include: {
      company: { select: { name: true } }
      booking: { select: { reference: true } }
      shipment: { select: { reference: true } }
      ownerStaff: { select: { name: true } }
    }
  }>,
): ExceptionItemView {
  return {
    id: row.id,
    companyId: row.companyId,
    companyName: row.company.name,
    bookingId: row.bookingId,
    bookingReference: row.booking?.reference ?? null,
    shipmentId: row.shipmentId,
    shipmentReference: row.shipment?.reference ?? null,
    exceptionType: row.exceptionType,
    reason: row.reason,
    status: row.status,
    ownerStaffId: row.ownerStaffId,
    ownerStaffName: row.ownerStaff?.name ?? null,
    dueAt: row.dueAt,
    nextAction: row.nextAction,
    lastCustomerUpdate: row.lastCustomerUpdate,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function resolveActiveCompanyEmailAndRecipients(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<{
  readonly companyName: string
  readonly primaryRecipientEmail: string | null
  readonly memberUserIds: readonly string[]
}> {
  const company = await tx.company.findUnique({
    where: { id: companyId },
    select: {
      name: true,
      primaryEmail: true,
      billingProfile: { select: { billingEmail: true } },
      memberships: {
        where: {
          status: "active",
          user: { deletedAt: null, staffRole: "none" },
        },
        orderBy: { createdAt: "asc" },
        select: {
          role: true,
          user: { select: { id: true, email: true } },
        },
      },
    },
  })

  if (!company) {
    return { companyName: "Customer", primaryRecipientEmail: null, memberUserIds: [] }
  }

  const adminEmail =
    company.memberships.find((m) => m.role === "customer_admin")?.user.email ?? null
  const memberEmail = company.memberships[0]?.user.email ?? null

  return {
    companyName: company.name,
    primaryRecipientEmail:
      company.primaryEmail || company.billingProfile?.billingEmail || adminEmail || memberEmail,
    memberUserIds: company.memberships.map((m) => m.user.id),
  }
}

async function createInAppNotificationsForCompany(
  tx: Prisma.TransactionClient,
  input: {
    readonly companyId: string
    readonly userIds: readonly string[]
    readonly title: string
    readonly body: string
    readonly resourceType: string
    readonly resourceId: string
    readonly reference: string
  },
): Promise<void> {
  if (input.userIds.length === 0) return
  for (const userId of input.userIds) {
    const notification = await tx.notification.create({
      data: {
        userId,
        companyId: input.companyId,
        title: input.title,
        body: input.body,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        reference: input.reference,
      },
    })
    await tx.notificationDelivery.create({
      data: {
        notificationId: notification.id,
        channel: "in_app",
        status: "sent",
      },
    })
  }
}

async function resolveShipmentNotificationTargets(
  tx: Prisma.TransactionClient,
  input: {
    readonly shipmentId: string
    readonly fallbackCompanyId: string
    readonly roles?: readonly ShipmentPartyRole[]
  },
): Promise<
  ReadonlyArray<{
    readonly companyId: string
    readonly companyName: string
    readonly primaryRecipientEmail: string | null
    readonly memberUserIds: readonly string[]
  }>
> {
  const activeParties = await tx.shipmentParty.findMany({
    where: { shipmentId: input.shipmentId, active: true },
    select: { companyId: true, role: true },
  })

  const matchingCompanyIds =
    activeParties.length === 0
      ? [input.fallbackCompanyId]
      : [
          ...new Set(
            activeParties
              .filter((party) => !input.roles || input.roles.includes(party.role))
              .map((party) => party.companyId),
          ),
        ]

  const finalCompanyIds =
    matchingCompanyIds.length > 0 ? matchingCompanyIds : [input.fallbackCompanyId]
  const seenUserIds = new Set<string>()
  const targets = []
  for (const companyId of finalCompanyIds) {
    const resolved = await resolveActiveCompanyEmailAndRecipients(tx, companyId)
    const uniqueUserIds = resolved.memberUserIds.filter((uid) => {
      if (seenUserIds.has(uid)) return false
      seenUserIds.add(uid)
      return true
    })
    targets.push({
      companyId,
      companyName: resolved.companyName,
      primaryRecipientEmail: resolved.primaryRecipientEmail,
      memberUserIds: uniqueUserIds,
    })
  }
  return targets
}

async function lockAndCheckIdempotency<T>(
  tx: Prisma.TransactionClient,
  scopeKey: string,
  requestHash: string,
  now: Date,
): Promise<T | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('idempotency'), hashtext(${scopeKey}))`
  const rows = await tx.$queryRaw<
    Array<{
      request_hash: string
      response_body: T
      expires_at: Date
    }>
  >`
    SELECT request_hash, response_body, expires_at
    FROM idempotency_keys
    WHERE scope_key = ${scopeKey}
    FOR UPDATE
  `
  const existing = rows[0]
  if (existing && existing.expires_at.getTime() > now.getTime()) {
    if (existing.request_hash !== requestHash) {
      throw new ConflictError(
        "Idempotency-Key was already used with a different request payload.",
        "idempotency_key_mismatch",
      )
    }
    return existing.response_body
  }
  return null
}

async function saveIdempotencyResult(
  tx: Prisma.TransactionClient,
  input: {
    readonly scopeKey: string
    readonly requestHash: string
    readonly statusCode: number
    readonly responseBody: unknown
    readonly now: Date
  },
): Promise<void> {
  const expiresAt = new Date(input.now.getTime() + 24 * 60 * 60 * 1000)
  await tx.idempotencyKey.upsert({
    where: { scopeKey: input.scopeKey },
    create: {
      scopeKey: input.scopeKey,
      requestHash: input.requestHash,
      statusCode: input.statusCode,
      responseBody: input.responseBody as Prisma.InputJsonValue,
      expiresAt,
    },
    update: {
      requestHash: input.requestHash,
      statusCode: input.statusCode,
      responseBody: input.responseBody as Prisma.InputJsonValue,
      expiresAt,
    },
  })
}

export class PrismaFulfilmentRepository implements FulfilmentRepository {
  async findShipmentByPublicReference(reference: string): Promise<ShipmentInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.shipment.findUnique({
      where: { reference },
      include: shipmentInclude,
    })
    return row ? mapShipment(row) : null
  }

  async listBookingsForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly status?: BookingStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly BookingInternal[]; readonly nextCursor: string | null }> {
    if (input.companyIds.length === 0) {
      return { items: [], nextCursor: null }
    }
    const prisma = getPrismaClient()
    const search = input.search?.trim()
    const rows = await prisma.booking.findMany({
      where: {
        AND: [
          { companyId: { in: [...input.companyIds] } },
          ...(input.status ? [{ status: input.status }] : []),
          ...(search
            ? [
                {
                  OR: [
                    { reference: { contains: search, mode: "insensitive" as const } },
                    { origin: { contains: search, mode: "insensitive" as const } },
                    { destination: { contains: search, mode: "insensitive" as const } },
                    { carrierReference: { contains: search, mode: "insensitive" as const } },
                  ],
                },
              ]
            : []),
          ...(input.cursor
            ? [
                {
                  OR: [
                    { createdAt: { lt: input.cursor.createdAt } },
                    { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
                  ],
                },
              ]
            : []),
        ],
      },
      include: bookingInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map(mapBooking),
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async findBookingById(bookingId: string): Promise<BookingInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: bookingInclude,
    })
    return row ? mapBooking(row) : null
  }

  async updateBookingDetailsAtomic(input: {
    readonly bookingId: string
    readonly actorId: string
    readonly contactName?: string
    readonly contactEmail?: string
    readonly contactPhone?: string | null
    readonly preferredCollectionDate?: Date | null
    readonly handlingInstructions?: string | null
    readonly collectionAddressId?: string
    readonly deliveryAddressId?: string
    readonly collectionAddress?: AddressSnapshot
    readonly deliveryAddress?: AddressSnapshot
    readonly agreedSellingMinor?: number
    readonly estimatedCostMinor?: number
    readonly isStaffReprice?: boolean
    readonly requestId: string
  }): Promise<BookingInternal> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({
        where: { id: input.bookingId },
        include: { shipment: { select: { id: true, status: true } } },
      })
      if (!booking) throw new NotFoundError("Booking not found.")
      if (input.isStaffReprice) {
        if (
          booking.replacesBookingId === null ||
          booking.status !== "awaiting_carrier_confirmation"
        ) {
          throw new ConflictError(
            "Operations staff can only reprice unconfirmed replacement bookings.",
            "replacement_reprice_not_allowed",
          )
        }
      } else {
        assertBookingChangeAllowed(booking.status, booking.shipment?.status)
      }

      let collectionSnapshot = input.collectionAddress
      if (!collectionSnapshot && input.collectionAddressId) {
        const addr = await tx.address.findFirst({
          where: { id: input.collectionAddressId, companyId: booking.companyId, deletedAt: null },
        })
        if (!addr) throw new NotFoundError("Collection saved address not found.")
        collectionSnapshot = {
          label: addr.label,
          companyName: addr.companyName,
          contactName: addr.contactName,
          streetLine1: addr.streetLine1,
          city: addr.city,
          postalCode: addr.postalCode,
          country: addr.country,
          phone: addr.phone,
        }
      }

      let deliverySnapshot = input.deliveryAddress
      if (!deliverySnapshot && input.deliveryAddressId) {
        const addr = await tx.address.findFirst({
          where: { id: input.deliveryAddressId, companyId: booking.companyId, deletedAt: null },
        })
        if (!addr) throw new NotFoundError("Delivery saved address not found.")
        deliverySnapshot = {
          label: addr.label,
          companyName: addr.companyName,
          contactName: addr.contactName,
          streetLine1: addr.streetLine1,
          city: addr.city,
          postalCode: addr.postalCode,
          country: addr.country,
          phone: addr.phone,
        }
      }

      const updated = await tx.booking.update({
        where: { id: booking.id },
        data: {
          ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
          ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
          ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
          ...(input.preferredCollectionDate !== undefined
            ? { preferredCollectionDate: input.preferredCollectionDate }
            : {}),
          ...(input.handlingInstructions !== undefined
            ? { handlingInstructions: input.handlingInstructions }
            : {}),
          ...(collectionSnapshot !== undefined
            ? { collectionAddressSnapshot: collectionSnapshot as unknown as Prisma.InputJsonValue }
            : {}),
          ...(deliverySnapshot !== undefined
            ? { deliveryAddressSnapshot: deliverySnapshot as unknown as Prisma.InputJsonValue }
            : {}),
          ...(input.isStaffReprice && input.agreedSellingMinor !== undefined
            ? { agreedSellingMinor: input.agreedSellingMinor }
            : {}),
          ...(input.isStaffReprice && input.estimatedCostMinor !== undefined
            ? { estimatedCostMinor: input.estimatedCostMinor }
            : {}),
        },
        include: bookingInclude,
      })

      if (
        booking.shipment &&
        (collectionSnapshot !== undefined || deliverySnapshot !== undefined)
      ) {
        await tx.shipment.update({
          where: { id: booking.shipment.id },
          data: {
            ...(collectionSnapshot !== undefined
              ? {
                  collectionAddressSnapshot: collectionSnapshot as unknown as Prisma.InputJsonValue,
                }
              : {}),
            ...(deliverySnapshot !== undefined
              ? { deliveryAddressSnapshot: deliverySnapshot as unknown as Prisma.InputJsonValue }
              : {}),
          },
        })
      }

      await tx.auditEvent.create({
        data: {
          companyId: booking.companyId,
          actorId: input.actorId,
          action: "fulfilment.booking_details_updated",
          resourceType: "booking",
          resourceId: booking.id,
          requestId: input.requestId,
        },
      })

      return mapBooking(updated)
    })
  }

  async confirmBookingAtomic(input: {
    readonly bookingId: string
    readonly carrierId: string
    readonly carrierReference: string
    readonly estimatedArrivalAt: Date | null
    readonly nextMilestone: string | null
    readonly notes: string | null
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<ConfirmBookingResult> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `booking.confirm:${input.bookingId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<ConfirmBookingResult>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          return { ...cached, idempotentReplay: true }
        }
      }

      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          company_id: string
          status: BookingStatus
          service: string
          origin: string
          destination: string
        }>
      >`
        SELECT id, reference, company_id, status, service, origin, destination
        FROM bookings
        WHERE id = ${input.bookingId}::uuid
        FOR UPDATE
      `
      const bookingRow = lockedRows[0]
      if (!bookingRow) {
        throw new NotFoundError("Booking not found.")
      }

      const existingShipment = await tx.shipment.findUnique({
        where: { bookingId: bookingRow.id },
        select: { id: true, reference: true },
      })

      if (bookingRow.status === "confirmed" && existingShipment) {
        return {
          bookingId: bookingRow.id,
          bookingReference: bookingRow.reference,
          shipmentId: existingShipment.id,
          shipmentReference: existingShipment.reference,
          status: "confirmed",
          idempotentReplay: true,
        }
      }

      if (bookingRow.status !== "awaiting_carrier_confirmation") {
        throw new ConflictError(
          `Booking cannot be confirmed when status is ${bookingRow.status.replaceAll("_", " ")}.`,
          "booking_not_awaiting_confirmation",
        )
      }

      const booking = await tx.booking.update({
        where: { id: bookingRow.id },
        data: {
          status: "confirmed",
          carrierId: input.carrierId,
          carrierReference: input.carrierReference,
          confirmedById: input.actorId,
          confirmedAt: now,
        },
        include: { carrier: { select: { name: true } } },
      })

      const shipment = await tx.shipment.create({
        data: {
          reference: generateFulfilmentReference("SS"),
          bookingId: booking.id,
          companyId: booking.companyId,
          carrierId: input.carrierId,
          assignedStaffId: input.actorId,
          status: "booked",
          service: booking.service,
          origin: booking.origin,
          destination: booking.destination,
          estimatedArrivalAt: input.estimatedArrivalAt,
          nextMilestone: input.nextMilestone ?? "Origin intake & collection scheduling",
          collectionAddressSnapshot: booking.collectionAddressSnapshot ?? undefined,
          deliveryAddressSnapshot: booking.deliveryAddressSnapshot ?? undefined,
          lastMilestoneAt: now,
        },
      })

      await tx.cargoInvoice.updateMany({
        where: { bookingId: booking.id, shipmentId: null },
        data: { shipmentId: shipment.id },
      })

      let partyRows: Array<{
        shipmentId: string
        companyId: string
        role: ShipmentPartyRole
        active: boolean
        assignedById: string
      }> = []

      if (booking.replacesBookingId) {
        const previousParties = await tx.shipmentParty.findMany({
          where: { shipment: { bookingId: booking.replacesBookingId }, active: true },
          select: { companyId: true, role: true },
        })
        partyRows = previousParties.map((party) => ({
          shipmentId: shipment.id,
          companyId: party.companyId,
          role: party.role,
          active: true,
          assignedById: input.actorId,
        }))
      }

      if (partyRows.length === 0) {
        partyRows = [
          {
            shipmentId: shipment.id,
            companyId: booking.companyId,
            role: "sender",
            active: true,
            assignedById: input.actorId,
          },
          {
            shipmentId: shipment.id,
            companyId: booking.companyId,
            role: "recipient",
            active: true,
            assignedById: input.actorId,
          },
          {
            shipmentId: shipment.id,
            companyId: booking.companyId,
            role: "payer",
            active: true,
            assignedById: input.actorId,
          },
        ]
      }

      await tx.shipmentParty.createMany({ data: partyRows })

      await tx.shipmentEvent.create({
        data: {
          shipmentId: shipment.id,
          status: "booked",
          title: "Carrier booking confirmed",
          location: booking.origin,
          notes:
            input.notes ??
            `Confirmed with ${booking.carrier?.name ?? "carrier"} (${input.carrierReference}).`,
          occurredAt: now,
          recordedAt: now,
          recordedById: input.actorId,
        },
      })

      await tx.exceptionItem.updateMany({
        where: {
          bookingId: booking.id,
          exceptionType: "overdue_carrier_confirmation",
          status: { in: ["open", "in_progress"] },
        },
        data: {
          status: "resolved",
          activeDedupeKey: null,
          resolvedById: input.actorId,
          resolvedAt: now,
        },
      })

      const contact = await resolveActiveCompanyEmailAndRecipients(tx, booking.companyId)
      await createInAppNotificationsForCompany(tx, {
        companyId: booking.companyId,
        userIds: contact.memberUserIds,
        title: `Booking ${booking.reference} confirmed`,
        body: `Shipment ${shipment.reference} created (${booking.origin} → ${booking.destination}).`,
        resourceType: "shipment",
        resourceId: shipment.id,
        reference: shipment.reference,
      })

      await tx.outboxEvent.create({
        data: {
          eventType: FULFILMENT_EVENT_TYPES.NOTIFY_BOOKING_CONFIRMED,
          aggregateType: "booking",
          aggregateId: booking.id,
          payload: {
            bookingId: booking.id,
            bookingReference: booking.reference,
            shipmentId: shipment.id,
            shipmentReference: shipment.reference,
            carrierReference: input.carrierReference,
            customerEmail: contact.primaryRecipientEmail,
            companyName: contact.companyName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: booking.companyId,
          actorId: input.actorId,
          action: "fulfilment.booking_confirmed",
          resourceType: "booking",
          resourceId: booking.id,
          requestId: input.requestId,
          metadata: {
            bookingReference: booking.reference,
            shipmentId: shipment.id,
            shipmentReference: shipment.reference,
            carrierId: input.carrierId,
            carrierReference: input.carrierReference,
          },
        },
      })

      const result: ConfirmBookingResult = {
        bookingId: booking.id,
        bookingReference: booking.reference,
        shipmentId: shipment.id,
        shipmentReference: shipment.reference,
        status: "confirmed",
        idempotentReplay: false,
      }

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: result,
          now,
        })
      }

      return result
    })
  }

  async rejectBookingAtomic(input: {
    readonly bookingId: string
    readonly reason: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<BookingInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; status: BookingStatus; company_id: string }>
      >`
        SELECT id, status, company_id
        FROM bookings
        WHERE id = ${input.bookingId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Booking not found.")
      assertBookingRejectable(row.status)

      const updated = await tx.booking.update({
        where: { id: row.id },
        data: {
          status: "rejected",
          rejectedById: input.actorId,
          rejectedAt: now,
          rejectionReason: input.reason,
        },
        include: bookingInclude,
      })

      await tx.exceptionItem.updateMany({
        where: {
          bookingId: row.id,
          exceptionType: "overdue_carrier_confirmation",
          status: { in: ["open", "in_progress"] },
        },
        data: {
          status: "resolved",
          activeDedupeKey: null,
          resolvedById: input.actorId,
          resolvedAt: now,
        },
      })

      const contact = await resolveActiveCompanyEmailAndRecipients(tx, row.company_id)
      await createInAppNotificationsForCompany(tx, {
        companyId: row.company_id,
        userIds: contact.memberUserIds,
        title: `Booking ${updated.reference} could not be confirmed`,
        body: input.reason,
        resourceType: "booking",
        resourceId: updated.id,
        reference: updated.reference,
      })

      await tx.outboxEvent.create({
        data: {
          eventType: FULFILMENT_EVENT_TYPES.NOTIFY_BOOKING_REJECTED,
          aggregateType: "booking",
          aggregateId: updated.id,
          payload: {
            bookingId: updated.id,
            bookingReference: updated.reference,
            reason: input.reason,
            customerEmail: contact.primaryRecipientEmail,
            companyName: contact.companyName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "fulfilment.booking_rejected",
          resourceType: "booking",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: { reason: input.reason },
        },
      })

      return mapBooking(updated)
    })
  }

  async listShipmentsForActor(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly status?: ShipmentStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly ShipmentInternal[]; readonly nextCursor: string | null }> {
    if (input.companyIds.length === 0) {
      return { items: [], nextCursor: null }
    }
    const prisma = getPrismaClient()
    const search = input.search?.trim()
    const companyIds = [...input.companyIds]

    const rows = await prisma.shipment.findMany({
      where: {
        AND: [
          input.isStaff
            ? {
                OR: [
                  { companyId: { in: companyIds } },
                  { parties: { some: { companyId: { in: companyIds }, active: true } } },
                ],
              }
            : {
                OR: [
                  {
                    parties: {
                      some: { companyId: { in: companyIds }, active: true },
                    },
                  },
                  {
                    AND: [
                      { companyId: { in: companyIds } },
                      { parties: { none: { active: true } } },
                    ],
                  },
                ],
              },
          ...(input.status ? [{ status: input.status }] : []),
          ...(search
            ? [
                {
                  OR: [
                    { reference: { contains: search, mode: "insensitive" as const } },
                    { origin: { contains: search, mode: "insensitive" as const } },
                    { destination: { contains: search, mode: "insensitive" as const } },
                    { service: { contains: search, mode: "insensitive" as const } },
                  ],
                },
              ]
            : []),
          ...(input.cursor
            ? [
                {
                  OR: [
                    { createdAt: { lt: input.cursor.createdAt } },
                    { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
                  ],
                },
              ]
            : []),
        ],
      },
      include: shipmentInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map(mapShipment),
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async findShipmentById(shipmentId: string): Promise<ShipmentInternal | null> {
    const prisma = getPrismaClient()
    const row = await prisma.shipment.findUnique({
      where: { id: shipmentId },
      include: shipmentInclude,
    })
    return row ? mapShipment(row) : null
  }

  async recordShipmentEventAtomic(input: {
    readonly shipmentId: string
    readonly status: ShipmentStatus
    readonly title: string
    readonly location: string | null
    readonly notes: string | null
    readonly internalNote: string | null
    readonly nextMilestone: string | null
    readonly estimatedArrivalAt: Date | null
    readonly occurredAt: Date
    readonly externalEventId: string | null
    readonly actorId: string | null
    readonly expectedCarrier?: { id: string; bookingReference?: string; carrierReference?: string }
    readonly requestId: string
  }): Promise<ShipmentInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          company_id: string
          status: ShipmentStatus
          last_milestone_at: Date | null
          carrier_id: string | null
          booking_reference: string
          carrier_reference: string | null
          is_replacement_booking: boolean
        }>
      >`
        SELECT
          s.id,
          s.reference,
          s.company_id,
          s.status,
          s.last_milestone_at,s.carrier_id,b.reference as booking_reference,b.carrier_reference,
          (b.replaces_booking_id IS NOT NULL) AS is_replacement_booking
        FROM shipments s
        JOIN bookings b ON b.id = s.booking_id
        WHERE s.id = ${input.shipmentId}::uuid
        FOR UPDATE OF s,b
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Shipment not found.")

      const expected = input.expectedCarrier
      if (
        expected &&
        (row.carrier_id !== expected.id ||
          (expected.bookingReference &&
            expected.bookingReference.toUpperCase() !== row.booking_reference) ||
          (expected.carrierReference !== undefined &&
            expected.carrierReference !== row.carrier_reference))
      ) {
        throw new ConflictError(
          "Carrier or booking does not match the shipment.",
          "carrier_mismatch",
        )
      }

      if (input.externalEventId) {
        const duplicate = await tx.shipmentEvent.findUnique({
          where: {
            shipmentId_externalEventId: {
              shipmentId: row.id,
              externalEventId: input.externalEventId,
            },
          },
        })
        if (duplicate) {
          const current = await tx.shipment.findUniqueOrThrow({
            where: { id: row.id },
            include: shipmentInclude,
          })
          return mapShipment(current)
        }
      }

      const [replacementInvoice, anyAcceptedIntake] = await Promise.all([
        tx.cargoInvoice.findFirst({
          where: { shipmentId: row.id, replacesInvoiceId: { not: null } },
          include: {
            intakeInspection: { select: { outcome: true } },
          },
        }),
        tx.intakeInspection.findFirst({
          where: { shipmentId: row.id, outcome: "accepted_at_intake" },
          select: { id: true },
        }),
      ])

      const isReplacementShipment = row.is_replacement_booking || replacementInvoice !== null
      const hasAcceptedIntake = isReplacementShipment
        ? replacementInvoice?.intakeInspection?.outcome === "accepted_at_intake"
        : anyAcceptedIntake !== null

      const { effectiveStatus, effectiveLastMilestoneAt } = resolveShipmentEventTransition({
        currentStatus: row.status,
        nextStatus: input.status,
        occurredAt: input.occurredAt,
        lastMilestoneAt: row.last_milestone_at,
        requiresAcceptedIntakeBeforeDispatch: isReplacementShipment,
        hasAcceptedIntake,
      })

      await tx.shipmentEvent.create({
        data: {
          shipmentId: row.id,
          status: input.status,
          title: input.title,
          location: input.location,
          notes: input.notes,
          internalNote: input.internalNote,
          occurredAt: input.occurredAt,
          recordedAt: now,
          recordedById: input.actorId,
          externalEventId: input.externalEventId,
        },
      })

      const isDelayed =
        row.last_milestone_at !== null &&
        input.occurredAt.getTime() < row.last_milestone_at.getTime()

      const updated = await tx.shipment.update({
        where: { id: row.id },
        data: {
          status: effectiveStatus,
          lastMilestoneAt: effectiveLastMilestoneAt,
          ...(!isDelayed && input.nextMilestone !== null
            ? { nextMilestone: input.nextMilestone }
            : {}),
          ...(input.estimatedArrivalAt !== null
            ? { estimatedArrivalAt: input.estimatedArrivalAt }
            : {}),
        },
        include: shipmentInclude,
      })

      const targets = await resolveShipmentNotificationTargets(tx, {
        shipmentId: row.id,
        fallbackCompanyId: row.company_id,
      })
      const notifiedEmails = new Set<string>()
      for (const target of targets) {
        await createInAppNotificationsForCompany(tx, {
          companyId: target.companyId,
          userIds: target.memberUserIds,
          title: `Shipment ${row.reference}: ${input.title}`,
          body: input.notes ?? `Status updated to ${effectiveStatus.replaceAll("_", " ")}.`,
          resourceType: "shipment",
          resourceId: row.id,
          reference: row.reference,
        })

        if (!target.primaryRecipientEmail || !notifiedEmails.has(target.primaryRecipientEmail)) {
          if (target.primaryRecipientEmail) notifiedEmails.add(target.primaryRecipientEmail)
          await tx.outboxEvent.create({
            data: {
              eventType: FULFILMENT_EVENT_TYPES.NOTIFY_SHIPMENT_MILESTONE,
              aggregateType: "shipment",
              aggregateId: row.id,
              payload: {
                shipmentId: row.id,
                shipmentReference: row.reference,
                title: input.title,
                status: effectiveStatus,
                location: input.location,
                customerEmail: target.primaryRecipientEmail,
                companyName: target.companyName,
              },
            },
          })
        }
      }

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "fulfilment.shipment_event_recorded",
          resourceType: "shipment",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: {
            status: input.status,
            effectiveStatus,
            title: input.title,
            occurredAt: input.occurredAt.toISOString(),
          },
        },
      })

      return mapShipment(updated)
    })
  }

  async updateShipmentAssignmentAtomic(input: {
    readonly shipmentId: string
    readonly carrierId?: string | null
    readonly assignedStaffId?: string | null
    readonly estimatedArrivalAt?: Date | null
    readonly nextMilestone?: string | null
    readonly parties?: readonly {
      readonly companyId: string
      readonly role: ShipmentPartyRole
      readonly active: boolean
    }[]
    readonly actorId: string
    readonly requestId: string
  }): Promise<ShipmentInternal> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const shipment = await tx.shipment.findUnique({ where: { id: input.shipmentId } })
      if (!shipment) throw new NotFoundError("Shipment not found.")

      if (input.assignedStaffId !== undefined && input.assignedStaffId !== null) {
        const staffUser = await tx.user.findUnique({
          where: { id: input.assignedStaffId },
          select: { id: true, staffRole: true, deletedAt: true },
        })
        if (!staffUser || staffUser.deletedAt !== null || staffUser.staffRole !== "operations") {
          throw new ValidationError("Select an active operations staff member.", {
            assignedStaffId: ["Assigned owner must be an active operations staff user."],
          })
        }
      }

      if (input.parties && input.parties.length > 0) {
        const requestedIds = [...new Set(input.parties.map((p) => p.companyId))]
        const existingCompanies = await tx.company.findMany({
          where: { id: { in: requestedIds }, status: "active" },
          select: { id: true },
        })
        if (existingCompanies.length !== requestedIds.length) {
          throw new ValidationError(
            "All assigned shipment party companies must exist and be active.",
          )
        }
      }

      await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          ...(input.carrierId !== undefined ? { carrierId: input.carrierId } : {}),
          ...(input.assignedStaffId !== undefined
            ? { assignedStaffId: input.assignedStaffId }
            : {}),
          ...(input.estimatedArrivalAt !== undefined
            ? { estimatedArrivalAt: input.estimatedArrivalAt }
            : {}),
          ...(input.nextMilestone !== undefined ? { nextMilestone: input.nextMilestone } : {}),
        },
      })

      if (input.parties && input.parties.length > 0) {
        for (const party of input.parties) {
          await tx.shipmentParty.upsert({
            where: {
              shipmentId_companyId_role: {
                shipmentId: shipment.id,
                companyId: party.companyId,
                role: party.role,
              },
            },
            create: {
              shipmentId: shipment.id,
              companyId: party.companyId,
              role: party.role,
              active: party.active,
              assignedById: input.actorId,
              revokedAt: party.active ? null : now,
            },
            update: {
              active: party.active,
              assignedById: input.actorId,
              revokedAt: party.active ? null : now,
            },
          })
        }
      }

      await tx.auditEvent.create({
        data: {
          companyId: shipment.companyId,
          actorId: input.actorId,
          action: "fulfilment.shipment_assignment_updated",
          resourceType: "shipment",
          resourceId: shipment.id,
          requestId: input.requestId,
        },
      })

      const updated = await tx.shipment.findUniqueOrThrow({
        where: { id: shipment.id },
        include: shipmentInclude,
      })
      return mapShipment(updated)
    })
  }

  async createCargoInvoiceAtomic(input: {
    readonly shipmentId: string
    readonly companyId: string
    readonly declaredCartonCount: number
    readonly goodsSummary: string
    readonly declaredValueMinor: number
    readonly currency: string
    readonly submitImmediately: boolean
    readonly replacesInvoiceId?: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{
    readonly cargoInvoice: CargoInvoiceView
    readonly replacementBookingId: string | null
    readonly replacementBookingReference: string | null
    readonly idempotentReplay: boolean
  }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `cargo_invoice.create:${input.shipmentId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{
          readonly cargoInvoice: CargoInvoiceView
          readonly replacementBookingId: string | null
          readonly replacementBookingReference: string | null
        }>(tx, scopeKey, input.requestHash, now)
        if (cached) {
          return { ...cached, idempotentReplay: true }
        }
      }

      const locked = await tx.$queryRaw<
        Array<{ id: string; booking_id: string; status: ShipmentStatus }>
      >`
        SELECT id, booking_id, status
        FROM shipments
        WHERE id = ${input.shipmentId}::uuid
        FOR UPDATE
      `
      const shipmentRow = locked[0]
      if (!shipmentRow) throw new NotFoundError("Shipment not found.")

      if (input.replacesInvoiceId) {
        if (shipmentRow.status !== "rejected_at_intake") {
          throw new ConflictError(
            `Replacement cargo invoice can only be created from a rejected at intake shipment (current: ${shipmentRow.status.replaceAll("_", " ")}).`,
            "shipment_not_rejected_at_intake",
          )
        }

        const original = await tx.cargoInvoice.findUnique({
          where: { id: input.replacesInvoiceId },
          include: { replacementInvoice: { select: { id: true } } },
        })
        if (!original || original.shipmentId !== shipmentRow.id) {
          throw new NotFoundError("Original cargo invoice not found on this shipment.")
        }
        if (original.status !== "rejected_at_intake") {
          throw new ConflictError(
            "Only a cargo invoice rejected at intake can be replaced.",
            "cargo_invoice_not_rejected",
          )
        }
        if (original.replacementInvoice) {
          throw new ConflictError(
            "A replacement cargo invoice has already been created for this rejected declaration.",
            "cargo_invoice_already_replaced",
          )
        }

        const originalBooking = await tx.booking.findUniqueOrThrow({
          where: { id: shipmentRow.booking_id },
          include: { replacementBooking: { select: { id: true } } },
        })
        if (originalBooking.replacementBooking) {
          throw new ConflictError(
            "A replacement booking already exists for this rejected booking.",
            "booking_already_replaced",
          )
        }

        const replacementBooking = await tx.booking.create({
          data: {
            reference: generateFulfilmentReference("BK"),
            quoteRequestId: originalBooking.quoteRequestId,
            quoteAcceptanceId: originalBooking.quoteAcceptanceId,
            replacesBookingId: originalBooking.id,
            companyId: originalBooking.companyId,
            status: "awaiting_carrier_confirmation",
            service: originalBooking.service,
            origin: originalBooking.origin,
            destination: originalBooking.destination,
            currency: originalBooking.currency,
            agreedSellingMinor: originalBooking.agreedSellingMinor,
            estimatedCostMinor: originalBooking.estimatedCostMinor,
            contactName: originalBooking.contactName,
            contactEmail: originalBooking.contactEmail,
            contactPhone: originalBooking.contactPhone,
            collectionAddressSnapshot: originalBooking.collectionAddressSnapshot ?? undefined,
            deliveryAddressSnapshot: originalBooking.deliveryAddressSnapshot ?? undefined,
            preferredCollectionDate: originalBooking.preferredCollectionDate,
            handlingInstructions: originalBooking.handlingInstructions,
          },
        })

        const created = await tx.cargoInvoice.create({
          data: {
            reference: generateFulfilmentReference("CI"),
            shipmentId: null,
            bookingId: replacementBooking.id,
            companyId: input.companyId,
            declaredCartonCount: input.declaredCartonCount,
            goodsSummary: input.goodsSummary,
            declaredValueMinor: input.declaredValueMinor,
            currency: input.currency,
            status: input.submitImmediately ? "submitted" : "draft",
            replacesInvoiceId: original.id,
            submittedAt: input.submitImmediately ? now : null,
            createdById: input.actorId,
          },
          include: cargoInvoiceInclude,
        })

        await tx.auditEvent.create({
          data: {
            companyId: input.companyId,
            actorId: input.actorId,
            action: "fulfilment.cargo_invoice_replaced",
            resourceType: "booking",
            resourceId: replacementBooking.id,
            requestId: input.requestId,
            metadata: {
              originalBookingId: originalBooking.id,
              originalShipmentId: shipmentRow.id,
              originalInvoiceId: original.id,
              replacementBookingId: replacementBooking.id,
              replacementBookingReference: replacementBooking.reference,
              replacementInvoiceId: created.id,
              declaredCartonCount: input.declaredCartonCount,
              status: created.status,
            },
          },
        })

        const view = mapCargoInvoice(created)
        const payload = {
          cargoInvoice: view,
          replacementBookingId: replacementBooking.id,
          replacementBookingReference: replacementBooking.reference,
        }

        if (scopeKey && input.requestHash) {
          await saveIdempotencyResult(tx, {
            scopeKey,
            requestHash: input.requestHash,
            statusCode: 201,
            responseBody: payload,
            now,
          })
        }

        return { ...payload, idempotentReplay: false }
      }

      assertOriginIntakeAllowed(shipmentRow.status)

      const created = await tx.cargoInvoice.create({
        data: {
          reference: generateFulfilmentReference("CI"),
          shipmentId: shipmentRow.id,
          bookingId: shipmentRow.booking_id,
          companyId: input.companyId,
          declaredCartonCount: input.declaredCartonCount,
          goodsSummary: input.goodsSummary,
          declaredValueMinor: input.declaredValueMinor,
          currency: input.currency,
          status: input.submitImmediately ? "submitted" : "draft",
          replacesInvoiceId: null,
          submittedAt: input.submitImmediately ? now : null,
          createdById: input.actorId,
        },
        include: cargoInvoiceInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "fulfilment.cargo_invoice_created",
          resourceType: "cargo_invoice",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            shipmentId: shipmentRow.id,
            declaredCartonCount: input.declaredCartonCount,
            status: created.status,
            replacesInvoiceId: null,
          },
        },
      })

      const view = mapCargoInvoice(created)
      const payload = {
        cargoInvoice: view,
        replacementBookingId: null,
        replacementBookingReference: null,
      }

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: payload,
          now,
        })
      }

      return { ...payload, idempotentReplay: false }
    })
  }

  async updateCargoInvoiceAtomic(input: {
    readonly shipmentId: string
    readonly invoiceId: string
    readonly declaredCartonCount?: number
    readonly goodsSummary?: string
    readonly declaredValueMinor?: number
    readonly currency?: string
    readonly submit?: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<CargoInvoiceView> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; shipment_id: string | null; company_id: string; status: string }>
      >`
        SELECT id, shipment_id, company_id, status::text AS status
        FROM cargo_invoices
        WHERE id = ${input.invoiceId}::uuid
        FOR UPDATE
      `
      const row = locked[0]
      if (!row || row.shipment_id !== input.shipmentId) {
        throw new NotFoundError("Cargo invoice not found for this shipment.")
      }
      if (row.status !== "draft") {
        throw new ConflictError(
          "Only draft cargo invoices can be edited or submitted.",
          "cargo_invoice_not_draft",
        )
      }

      const updated = await tx.cargoInvoice.update({
        where: { id: row.id },
        data: {
          ...(input.declaredCartonCount !== undefined
            ? { declaredCartonCount: input.declaredCartonCount }
            : {}),
          ...(input.goodsSummary !== undefined ? { goodsSummary: input.goodsSummary } : {}),
          ...(input.declaredValueMinor !== undefined
            ? { declaredValueMinor: input.declaredValueMinor }
            : {}),
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
          ...(input.submit ? { status: "submitted", submittedAt: now } : {}),
        },
        include: cargoInvoiceInclude,
      })

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: input.submit
            ? "fulfilment.cargo_invoice_submitted"
            : "fulfilment.cargo_invoice_updated",
          resourceType: "cargo_invoice",
          resourceId: row.id,
          requestId: input.requestId,
          metadata: {
            shipmentId: input.shipmentId,
            status: updated.status,
          },
        },
      })

      return mapCargoInvoice(updated)
    })
  }

  async recordIntakeInspectionAtomic(input: {
    readonly shipmentId: string
    readonly cargoInvoiceId: string
    readonly observedCartons: number
    readonly condition: IntakeCondition
    readonly reason: string | null
    readonly evidenceNotes: string | null
    readonly heldCartonsAction: string | null
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{
    readonly cargoInvoice: CargoInvoiceView
    readonly shipmentStatus: ShipmentStatus
    readonly idempotentReplay: boolean
  }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `intake.inspect:${input.cargoInvoiceId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<{
          readonly cargoInvoice: CargoInvoiceView
          readonly shipmentStatus: ShipmentStatus
        }>(tx, scopeKey, input.requestHash, now)
        if (cached) {
          return { ...cached, idempotentReplay: true }
        }
      }

      const lockedShipment = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          booking_id: string
          company_id: string
          status: ShipmentStatus
          is_replacement_booking: boolean
        }>
      >`
        SELECT
          s.id,
          s.reference,
          s.booking_id,
          s.company_id,
          s.status,
          (b.replaces_booking_id IS NOT NULL) AS is_replacement_booking
        FROM shipments s
        JOIN bookings b ON b.id = s.booking_id
        WHERE s.id = ${input.shipmentId}::uuid
        FOR UPDATE OF s
      `
      const shipmentRow = lockedShipment[0]
      if (!shipmentRow) throw new NotFoundError("Shipment not found.")

      assertOriginIntakeAllowed(shipmentRow.status)

      const lockedInvoice = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          shipment_id: string
          declared_carton_count: number
          status: string
        }>
      >`
        SELECT id, reference, shipment_id, declared_carton_count, status
        FROM cargo_invoices
        WHERE id = ${input.cargoInvoiceId}::uuid
        FOR UPDATE
      `
      const invoiceRow = lockedInvoice[0]
      if (!invoiceRow || invoiceRow.shipment_id !== shipmentRow.id) {
        throw new NotFoundError("Cargo invoice not found for this shipment.")
      }
      if (invoiceRow.status !== "submitted") {
        throw new ConflictError(
          `Cargo invoice cannot be inspected when status is ${invoiceRow.status.replaceAll("_", " ")}.`,
          "cargo_invoice_not_submitted",
        )
      }

      const evaluation = evaluateIntakeInspection({
        expectedCartons: invoiceRow.declared_carton_count,
        observedCartons: input.observedCartons,
        condition: input.condition,
      })

      const inspection = await tx.intakeInspection.create({
        data: {
          cargoInvoiceId: invoiceRow.id,
          shipmentId: shipmentRow.id,
          expectedCartons: invoiceRow.declared_carton_count,
          observedCartons: input.observedCartons,
          condition: input.condition,
          outcome: evaluation.outcome,
          reason:
            input.reason ??
            (evaluation.blocksDispatch
              ? `Observed ${input.observedCartons} of ${invoiceRow.declared_carton_count} declared cartons (${input.condition}).`
              : "Complete undamaged carton count verified."),
          evidenceNotes: input.evidenceNotes,
          heldCartonsAction: input.heldCartonsAction,
          inspectorId: input.actorId,
          inspectedAt: now,
        },
      })

      const updatedInvoice = await tx.cargoInvoice.update({
        where: { id: invoiceRow.id },
        data: { status: evaluation.outcome },
        include: cargoInvoiceInclude,
      })

      let nextShipmentStatus: ShipmentStatus = shipmentRow.status
      if (evaluation.blocksDispatch) {
        nextShipmentStatus = "rejected_at_intake"
        const rejectionNote =
          inspection.reason ??
          `Observed ${input.observedCartons} of ${invoiceRow.declared_carton_count} declared cartons (${input.condition}).`

        await tx.booking.update({
          where: { id: shipmentRow.booking_id },
          data: {
            status: "rejected",
            rejectedById: input.actorId,
            rejectedAt: now,
            rejectionReason: rejectionNote,
          },
        })

        await tx.pickup.updateMany({
          where: {
            shipmentId: shipmentRow.id,
            status: { in: ["requested", "scheduled"] },
          },
          data: {
            status: "cancelled",
            updatedById: input.actorId,
          },
        })

        await tx.shipment.update({
          where: { id: shipmentRow.id },
          data: {
            status: "rejected_at_intake",
            nextMilestone:
              "Booking & shipment closed; submit replacement cargo invoice for new booking",
            lastMilestoneAt: now,
          },
        })

        await tx.shipmentEvent.create({
          data: {
            shipmentId: shipmentRow.id,
            status: "rejected_at_intake",
            title: "Rejected at origin intake",
            notes: inspection.reason,
            occurredAt: now,
            recordedAt: now,
            recordedById: input.actorId,
          },
        })

        const dedupeKey = `intake_rejection:${shipmentRow.id}`
        await tx.exceptionItem.upsert({
          where: { activeDedupeKey: dedupeKey },
          create: {
            companyId: shipmentRow.company_id,
            shipmentId: shipmentRow.id,
            exceptionType: "intake_rejection",
            activeDedupeKey: dedupeKey,
            reason: inspection.reason ?? "Origin cargo intake discrepancy",
            status: "open",
            nextAction: "Coordinate held cartons and replacement cargo invoice with sender.",
          },
          update: {
            reason: inspection.reason ?? "Origin cargo intake discrepancy",
          },
        })

        const targets = await resolveShipmentNotificationTargets(tx, {
          shipmentId: shipmentRow.id,
          fallbackCompanyId: shipmentRow.company_id,
          roles: ["sender"],
        })
        const notifiedEmails = new Set<string>()
        for (const target of targets) {
          await createInAppNotificationsForCompany(tx, {
            companyId: target.companyId,
            userIds: target.memberUserIds,
            title: `Shipment ${shipmentRow.reference} rejected at origin intake`,
            body:
              inspection.reason ??
              "Observed cargo differed from declared cartons. Submit a replacement cargo invoice.",
            resourceType: "shipment",
            resourceId: shipmentRow.id,
            reference: shipmentRow.reference,
          })

          if (!target.primaryRecipientEmail || !notifiedEmails.has(target.primaryRecipientEmail)) {
            if (target.primaryRecipientEmail) notifiedEmails.add(target.primaryRecipientEmail)
            await tx.outboxEvent.create({
              data: {
                eventType: FULFILMENT_EVENT_TYPES.NOTIFY_INTAKE_REJECTED,
                aggregateType: "shipment",
                aggregateId: shipmentRow.id,
                payload: {
                  shipmentId: shipmentRow.id,
                  shipmentReference: shipmentRow.reference,
                  cargoInvoiceReference: updatedInvoice.reference,
                  expectedCartons: invoiceRow.declared_carton_count,
                  observedCartons: input.observedCartons,
                  condition: input.condition,
                  reason: inspection.reason,
                  customerEmail: target.primaryRecipientEmail,
                  companyName: target.companyName,
                },
              },
            })
          }
        }
      } else {
        nextShipmentStatus =
          shipmentRow.status === "booked" ? "awaiting_pickup" : shipmentRow.status

        const replacementInvoice = updatedInvoice.replacesInvoiceId
          ? updatedInvoice
          : await tx.cargoInvoice.findFirst({
              where: { shipmentId: shipmentRow.id, replacesInvoiceId: { not: null } },
              select: { id: true, reference: true, status: true },
            })
        const readyForDispatch = isShipmentDispatchReady({
          isReplacementShipment: shipmentRow.is_replacement_booking || replacementInvoice !== null,
          hasAcceptedReplacementIntake: replacementInvoice?.status === "accepted_at_intake",
        })
        const nextMilestone = readyForDispatch
          ? "Origin intake accepted; ready for dispatch"
          : replacementInvoice
            ? `Replacement cargo invoice ${replacementInvoice.reference} requires origin intake inspection before dispatch`
            : "Replacement cargo invoice requires origin intake inspection before dispatch"

        await tx.shipment.update({
          where: { id: shipmentRow.id },
          data: {
            status: nextShipmentStatus,
            nextMilestone,
            lastMilestoneAt: now,
          },
        })

        await tx.shipmentEvent.create({
          data: {
            shipmentId: shipmentRow.id,
            status: nextShipmentStatus,
            title: "Accepted at origin intake",
            notes: `Verified ${input.observedCartons} intact cartons against ${updatedInvoice.reference}.`,
            occurredAt: now,
            recordedAt: now,
            recordedById: input.actorId,
          },
        })

        if (readyForDispatch) {
          const replacedShipmentIds: string[] = [shipmentRow.id]
          if (updatedInvoice.replacesInvoiceId) {
            const prevInvoice = await tx.cargoInvoice.findUnique({
              where: { id: updatedInvoice.replacesInvoiceId },
              select: { shipmentId: true },
            })
            if (prevInvoice?.shipmentId) {
              replacedShipmentIds.push(prevInvoice.shipmentId)
            }
          }

          await tx.exceptionItem.updateMany({
            where: {
              shipmentId: { in: replacedShipmentIds },
              exceptionType: "intake_rejection",
              status: { in: ["open", "in_progress"] },
            },
            data: {
              status: "resolved",
              activeDedupeKey: null,
              resolvedById: input.actorId,
              resolvedAt: now,
            },
          })
        }
      }

      await tx.auditEvent.create({
        data: {
          companyId: shipmentRow.company_id,
          actorId: input.actorId,
          action: "fulfilment.intake_inspected",
          resourceType: "intake_inspection",
          resourceId: inspection.id,
          requestId: input.requestId,
          metadata: {
            shipmentId: shipmentRow.id,
            cargoInvoiceId: updatedInvoice.id,
            expectedCartons: inspection.expectedCartons,
            observedCartons: inspection.observedCartons,
            outcome: inspection.outcome,
          },
        },
      })

      const cargoInvoiceView = mapCargoInvoice({
        ...updatedInvoice,
        intakeInspection: inspection,
      })

      const payloadResult = {
        cargoInvoice: cargoInvoiceView,
        shipmentStatus: nextShipmentStatus,
      }

      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: payloadResult,
          now,
        })
      }

      return { ...payloadResult, idempotentReplay: false }
    })
  }

  async listPickupsForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly isStaff?: boolean
    readonly status?: PickupStatus
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly PickupView[]; readonly nextCursor: string | null }> {
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }
    const prisma = getPrismaClient()
    const companyIds = [...input.companyIds]
    const rows = await prisma.pickup.findMany({
      where: {
        AND: [
          input.isStaff
            ? { companyId: { in: companyIds } }
            : {
                shipment: {
                  OR: [
                    {
                      parties: {
                        some: { companyId: { in: companyIds }, role: "sender", active: true },
                      },
                    },
                    {
                      AND: [
                        { companyId: { in: companyIds } },
                        { parties: { none: { active: true } } },
                      ],
                    },
                  ],
                },
              },
          ...(input.status ? [{ status: input.status }] : []),
          ...(input.cursor
            ? [
                {
                  OR: [
                    { createdAt: { lt: input.cursor.createdAt } },
                    { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
                  ],
                },
              ]
            : []),
        ],
      },
      include: {
        shipment: {
          select: {
            reference: true,
            cargoInvoices: {
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: 1,
              select: { status: true, reference: true },
            },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map(mapPickup),
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async findPickupById(pickupId: string): Promise<PickupView | null> {
    const prisma = getPrismaClient()
    const row = await prisma.pickup.findUnique({
      where: { id: pickupId },
      include: {
        shipment: {
          select: {
            reference: true,
            cargoInvoices: {
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: 1,
              select: { status: true, reference: true },
            },
          },
        },
      },
    })
    return row ? mapPickup(row) : null
  }

  async createPickupAtomic(input: {
    readonly shipmentId: string
    readonly scheduledDate: Date
    readonly windowLabel: string
    readonly timezone: string
    readonly addressId?: string
    readonly address?: AddressSnapshot
    readonly contactName: string
    readonly contactPhone: string | null
    readonly instructions: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<PickupView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const shipment = await tx.shipment.findUnique({
        where: { id: input.shipmentId },
        include: { company: { select: { name: true } } },
      })
      if (!shipment) throw new NotFoundError("Shipment not found.")
      if (
        shipment.status === "cancelled" ||
        shipment.status === "delivered" ||
        shipment.status === "rejected_at_intake"
      ) {
        throw new ConflictError(
          `Cannot schedule pickup when shipment status is ${shipment.status.replaceAll("_", " ")}.`,
          "shipment_not_eligible_for_pickup",
        )
      }

      let addressSnapshot = input.address
      if (!addressSnapshot && input.addressId) {
        const addr = await tx.address.findFirst({
          where: { id: input.addressId, companyId: shipment.companyId, deletedAt: null },
        })
        if (!addr) throw new NotFoundError("Saved address not found.")
        addressSnapshot = {
          label: addr.label,
          companyName: addr.companyName,
          contactName: addr.contactName,
          streetLine1: addr.streetLine1,
          city: addr.city,
          postalCode: addr.postalCode,
          country: addr.country,
          phone: addr.phone,
        }
      }
      if (!addressSnapshot) {
        addressSnapshot = parseSnapshot(shipment.collectionAddressSnapshot) ?? {
          companyName: shipment.company.name,
          contactName: input.contactName,
          streetLine1: `${shipment.origin} collection point`,
          city: shipment.origin,
          country: shipment.origin,
        }
      }

      const created = await tx.pickup.create({
        data: {
          reference: generateFulfilmentReference("PU"),
          shipmentId: shipment.id,
          companyId: shipment.companyId,
          scheduledDate: input.scheduledDate,
          windowLabel: input.windowLabel,
          timezone: input.timezone,
          addressSnapshot: addressSnapshot as unknown as Prisma.InputJsonValue,
          contactName: input.contactName,
          contactPhone: input.contactPhone,
          instructions: input.instructions,
          status: "requested",
          createdById: input.actorId,
        },
        include: { shipment: { select: { reference: true } } },
      })

      await tx.auditEvent.create({
        data: {
          companyId: shipment.companyId,
          actorId: input.actorId,
          action: "fulfilment.pickup_created",
          resourceType: "pickup",
          resourceId: created.id,
          requestId: input.requestId,
        },
      })

      return mapPickup(created)
    })
  }

  async updatePickupAtomic(input: {
    readonly pickupId: string
    readonly scheduledDate?: Date
    readonly windowLabel?: string
    readonly timezone?: string
    readonly address?: AddressSnapshot
    readonly contactName?: string
    readonly contactPhone?: string | null
    readonly instructions?: string | null
    readonly status?: PickupStatus
    readonly actorId: string
    readonly isStaff: boolean
    readonly requestId: string
  }): Promise<PickupView> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const existing = await tx.pickup.findUnique({
        where: { id: input.pickupId },
        include: { shipment: { select: { id: true, reference: true, status: true } } },
      })
      if (!existing) throw new NotFoundError("Pickup not found.")

      if (
        existing.shipment.status === "cancelled" ||
        existing.shipment.status === "rejected_at_intake" ||
        existing.shipment.status === "delivered"
      ) {
        throw new ConflictError(
          `Pickup cannot be updated when shipment status is ${existing.shipment.status.replaceAll("_", " ")}.`,
          "pickup_closed",
        )
      }

      const updated = await tx.pickup.update({
        where: { id: existing.id },
        data: {
          ...(input.scheduledDate !== undefined ? { scheduledDate: input.scheduledDate } : {}),
          ...(input.windowLabel !== undefined ? { windowLabel: input.windowLabel } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.address !== undefined
            ? { addressSnapshot: input.address as unknown as Prisma.InputJsonValue }
            : {}),
          ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
          ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
          ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          updatedById: input.actorId,
        },
        include: { shipment: { select: { reference: true } } },
      })

      if (input.isStaff && input.status === "missed") {
        const dedupeKey = `missed_pickup:${existing.id}`
        await tx.exceptionItem.upsert({
          where: { activeDedupeKey: dedupeKey },
          create: {
            companyId: existing.companyId,
            shipmentId: existing.shipmentId,
            exceptionType: "missed_pickup",
            activeDedupeKey: dedupeKey,
            reason: `Pickup ${existing.reference} was missed (${existing.windowLabel} ${existing.timezone}).`,
            status: "open",
            nextAction: "Reschedule collection window with sender and carrier.",
          },
          update: {},
        })
      } else if (input.isStaff && (input.status === "scheduled" || input.status === "collected")) {
        await tx.exceptionItem.updateMany({
          where: {
            shipmentId: existing.shipmentId,
            exceptionType: "missed_pickup",
            status: { in: ["open", "in_progress"] },
          },
          data: {
            status: "resolved",
            activeDedupeKey: null,
            resolvedById: input.actorId,
            resolvedAt: now,
          },
        })
      }

      await tx.auditEvent.create({
        data: {
          companyId: existing.companyId,
          actorId: input.actorId,
          action: "fulfilment.pickup_updated",
          resourceType: "pickup",
          resourceId: existing.id,
          requestId: input.requestId,
          metadata: { status: updated.status },
        },
      })

      return mapPickup(updated)
    })
  }

  async findDeliveryByShipmentId(shipmentId: string): Promise<DeliveryView | null> {
    const prisma = getPrismaClient()
    const row = await prisma.delivery.findUnique({ where: { shipmentId } })
    if (!row) return null
    return {
      id: row.id,
      shipmentId: row.shipmentId,
      companyId: row.companyId,
      receivedByName: row.receivedByName,
      deliveredAt: row.deliveredAt,
      timezone: row.timezone,
      condition: row.condition,
      expectedPackages: row.expectedPackages,
      observedPackages: row.observedPackages,
      outcome: row.outcome,
      evidenceNotes: row.evidenceNotes,
      evidenceReference: row.evidenceReference,
      createdAt: row.createdAt,
    }
  }

  async recordDeliveryAtomic(input: {
    readonly shipmentId: string
    readonly receivedByName: string
    readonly deliveredAt: Date
    readonly timezone: string
    readonly condition: DeliveryCondition
    readonly expectedPackages?: number
    readonly observedPackages: number
    readonly evidenceNotes: string | null
    readonly evidenceReference: string | null
    readonly actorId: string
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly requestId: string
  }): Promise<RecordDeliveryResult> {
    const prisma = getPrismaClient()
    const now = new Date()
    const scopeKey = `shipment.delivery:${input.shipmentId}:${input.idempotencyKey}`

    return prisma.$transaction(async (tx) => {
      const cached = await lockAndCheckIdempotency<RecordDeliveryResult>(
        tx,
        scopeKey,
        input.requestHash,
        now,
      )
      if (cached) {
        return { ...cached, idempotentReplay: true }
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string
          reference: string
          booking_id: string
          company_id: string
          status: ShipmentStatus
          last_milestone_at: Date | null
          currency: string
          is_replacement_booking: boolean
        }>
      >`
        SELECT
          s.id,
          s.reference,
          s.booking_id,
          s.company_id,
          s.status,
          s.last_milestone_at,
          b.currency,
          (b.replaces_booking_id IS NOT NULL) AS is_replacement_booking
        FROM shipments s
        JOIN bookings b ON b.id = s.booking_id
        WHERE s.id = ${input.shipmentId}::uuid
        FOR UPDATE OF s
      `
      const row = locked[0]
      if (!row) throw new NotFoundError("Shipment not found.")

      if (row.status === "cancelled" || row.status === "rejected_at_intake") {
        throw new ConflictError(
          `Cannot record delivery for a ${row.status.replaceAll("_", " ")} shipment.`,
          "shipment_closed",
        )
      }

      const existingDelivery = await tx.delivery.findUnique({ where: { shipmentId: row.id } })
      if (existingDelivery) {
        throw new ConflictError(
          "A delivery handoff has already been recorded for this shipment.",
          "delivery_already_recorded",
        )
      }

      const [replacementInvoice, anyAcceptedIntake, cargoSum] = await Promise.all([
        tx.cargoInvoice.findFirst({
          where: { shipmentId: row.id, replacesInvoiceId: { not: null } },
          include: {
            intakeInspection: { select: { outcome: true, observedCartons: true } },
          },
        }),
        tx.intakeInspection.findFirst({
          where: { shipmentId: row.id, outcome: "accepted_at_intake" },
          orderBy: [{ inspectedAt: "desc" }],
          select: { observedCartons: true },
        }),
        tx.cargoItem.aggregate({
          where: { quoteRequest: { bookings: { some: { id: row.booking_id } } } },
          _sum: { packageCount: true },
        }),
      ])

      const isReplacementShipment = row.is_replacement_booking || replacementInvoice !== null
      const acceptedReplacementIntake =
        replacementInvoice?.intakeInspection?.outcome === "accepted_at_intake"
          ? replacementInvoice.intakeInspection
          : null

      assertReplacementDeliveryAllowed({
        isReplacementShipment,
        hasAcceptedIntake: acceptedReplacementIntake !== null,
      })

      const authoritativeExpectedPackages = resolveAuthoritativeExpectedPackages({
        acceptedIntakeCartons: isReplacementShipment
          ? (acceptedReplacementIntake?.observedCartons ?? null)
          : (anyAcceptedIntake?.observedCartons ?? null),
        quoteCargoPackageTotal: cargoSum._sum.packageCount ?? null,
        submittedExpectedPackages: input.expectedPackages,
      })

      const evaluation = evaluateDeliveryOutcome({
        expectedPackages: authoritativeExpectedPackages,
        observedPackages: input.observedPackages,
        condition: input.condition,
      })

      const created = await tx.delivery.create({
        data: {
          shipmentId: row.id,
          companyId: row.company_id,
          receivedByName: input.receivedByName,
          deliveredAt: input.deliveredAt,
          timezone: input.timezone,
          condition: input.condition,
          expectedPackages: authoritativeExpectedPackages,
          observedPackages: input.observedPackages,
          outcome: evaluation.outcome,
          evidenceNotes: input.evidenceNotes,
          evidenceReference: input.evidenceReference,
          recordedById: input.actorId,
        },
      })

      const effectiveLastMilestoneAt =
        row.last_milestone_at && row.last_milestone_at > input.deliveredAt
          ? row.last_milestone_at
          : input.deliveredAt

      let finalShipmentStatus: ShipmentStatus = row.status
      if (evaluation.marksDelivered) {
        finalShipmentStatus = "delivered"
        await tx.shipment.update({
          where: { id: row.id },
          data: {
            status: "delivered",
            deliveredAt: input.deliveredAt,
            lastMilestoneAt: effectiveLastMilestoneAt,
            nextMilestone: "Delivery completed",
          },
        })
        await tx.shipmentEvent.create({
          data: {
            shipmentId: row.id,
            status: "delivered",
            title: "Delivered",
            notes: `Received by ${input.receivedByName} (${input.observedPackages}/${authoritativeExpectedPackages} packages, ${input.condition.replaceAll("_", " ")}).`,
            occurredAt: input.deliveredAt,
            recordedAt: now,
            recordedById: input.actorId,
          },
        })
      } else {
        await tx.shipment.update({
          where: { id: row.id },
          data: {
            nextMilestone: "Delivery exception under review",
            lastMilestoneAt: effectiveLastMilestoneAt,
          },
        })
        await tx.shipmentEvent.create({
          data: {
            shipmentId: row.id,
            status: row.status,
            title: "Delivery exception recorded",
            notes: `Observed ${input.observedPackages} of ${authoritativeExpectedPackages} packages (${input.condition.replaceAll("_", " ")}).`,
            occurredAt: input.deliveredAt,
            recordedAt: now,
            recordedById: input.actorId,
          },
        })

        const dedupeKey = `delivery_exception:${row.id}`
        await tx.exceptionItem.upsert({
          where: { activeDedupeKey: dedupeKey },
          create: {
            companyId: row.company_id,
            shipmentId: row.id,
            exceptionType: "delivery_exception",
            activeDedupeKey: dedupeKey,
            reason: `Delivery exception: observed ${input.observedPackages}/${authoritativeExpectedPackages} packages (${input.condition.replaceAll("_", " ")}).`,
            status: "open",
            nextAction: "Review destination evidence and coordinate claim assessment.",
          },
          update: {},
        })

        const existingClaim = await tx.claim.findFirst({
          where: {
            shipmentId: row.id,
            status: { notIn: ["declined", "settled"] },
            claimType: { in: ["damaged_cargo", "missing_cargo"] },
          },
          select: { id: true },
        })
        if (!existingClaim) {
          const [inspections, cargoInvoices] = await Promise.all([
            tx.intakeInspection.findMany({
              where: { shipmentId: row.id },
              select: { outcome: true },
            }),
            tx.cargoInvoice.findMany({
              where: { shipmentId: row.id },
              select: { status: true },
            }),
          ])
          const outcomes: Array<"accepted_at_intake" | "rejected_at_intake"> = inspections.map(
            (i) => i.outcome,
          )
          if (cargoInvoices.some((ci) => ci.status === "rejected_at_intake")) {
            outcomes.push("rejected_at_intake")
          }
          const uninspectedSubmittedCount = cargoInvoices.filter(
            (ci) => ci.status === "submitted",
          ).length
          const intakeEligibility = evaluateClaimIntakeEligibility(outcomes, {
            uninspectedSubmittedCount,
          })
          const autoClaimType =
            input.condition === "shortage_reported" ||
            input.observedPackages < authoritativeExpectedPackages
              ? "missing_cargo"
              : "damaged_cargo"
          const claimDescription = `Automatically opened from delivery exception: observed ${input.observedPackages} of ${authoritativeExpectedPackages} packages (${input.condition.replaceAll("_", " ")}). Received by ${input.receivedByName}. ${input.evidenceNotes}`

          const autoClaim = await tx.claim.create({
            data: {
              reference: generateBillingReference("CLM"),
              companyId: row.company_id,
              shipmentId: row.id,
              claimType: autoClaimType,
              subject: `Delivery exception claim for ${row.reference}`,
              description: claimDescription,
              status: "open",
              intakeEligibility,
              currency: row.currency || "USD",
              claimedLossMinor: 0,
              createdById: input.actorId,
              messages: {
                create: {
                  authorId: input.actorId,
                  isInternal: false,
                  body: claimDescription,
                },
              },
            },
          })

          await tx.auditEvent.create({
            data: {
              companyId: row.company_id,
              actorId: input.actorId,
              action: "billing.claim_auto_opened",
              resourceType: "claim",
              resourceId: autoClaim.id,
              requestId: input.requestId,
              metadata: {
                reference: autoClaim.reference,
                shipmentId: row.id,
                claimType: autoClaimType,
                intakeEligibility,
              },
            },
          })
        }
      }

      const targets = await resolveShipmentNotificationTargets(tx, {
        shipmentId: row.id,
        fallbackCompanyId: row.company_id,
        roles: ["recipient"],
      })
      const notifiedEmails = new Set<string>()
      for (const target of targets) {
        await createInAppNotificationsForCompany(tx, {
          companyId: target.companyId,
          userIds: target.memberUserIds,
          title: evaluation.marksDelivered
            ? `Shipment ${row.reference} delivered`
            : `Delivery exception on shipment ${row.reference}`,
          body: evaluation.marksDelivered
            ? `Received by ${input.receivedByName} on ${input.deliveredAt.toISOString()}.`
            : `Observed ${input.observedPackages} of ${authoritativeExpectedPackages} packages (${input.condition.replaceAll("_", " ")}).`,
          resourceType: "shipment",
          resourceId: row.id,
          reference: row.reference,
        })

        if (!target.primaryRecipientEmail || !notifiedEmails.has(target.primaryRecipientEmail)) {
          if (target.primaryRecipientEmail) notifiedEmails.add(target.primaryRecipientEmail)
          await tx.outboxEvent.create({
            data: {
              eventType: FULFILMENT_EVENT_TYPES.NOTIFY_DELIVERY_RECORDED,
              aggregateType: "shipment",
              aggregateId: row.id,
              payload: {
                shipmentId: row.id,
                shipmentReference: row.reference,
                outcome: evaluation.outcome,
                receivedByName: input.receivedByName,
                observedPackages: input.observedPackages,
                expectedPackages: authoritativeExpectedPackages,
                condition: input.condition,
                customerEmail: target.primaryRecipientEmail,
                companyName: target.companyName,
              },
            },
          })
        }
      }

      await tx.auditEvent.create({
        data: {
          companyId: row.company_id,
          actorId: input.actorId,
          action: "fulfilment.delivery_recorded",
          resourceType: "delivery",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            shipmentId: row.id,
            outcome: evaluation.outcome,
            observedPackages: input.observedPackages,
            expectedPackages: authoritativeExpectedPackages,
          },
        },
      })

      const deliveryView: DeliveryView = {
        id: created.id,
        shipmentId: created.shipmentId,
        companyId: created.companyId,
        receivedByName: created.receivedByName,
        deliveredAt: created.deliveredAt,
        timezone: created.timezone,
        condition: created.condition,
        expectedPackages: created.expectedPackages,
        observedPackages: created.observedPackages,
        outcome: created.outcome,
        evidenceNotes: created.evidenceNotes,
        evidenceReference: created.evidenceReference,
        createdAt: created.createdAt,
      }

      const result: RecordDeliveryResult = {
        delivery: deliveryView,
        shipmentStatus: finalShipmentStatus,
        idempotentReplay: false,
      }

      await saveIdempotencyResult(tx, {
        scopeKey,
        requestHash: input.requestHash,
        statusCode: 201,
        responseBody: result,
        now,
      })

      return result
    })
  }

  async listBookingChangeRequestsForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly status?: BookingChangeStatus
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{
    readonly items: readonly BookingChangeRequestView[]
    readonly nextCursor: string | null
  }> {
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }
    const prisma = getPrismaClient()
    const rows = await prisma.bookingChangeRequest.findMany({
      where: {
        companyId: { in: [...input.companyIds] },
        ...(input.status ? { status: input.status } : {}),
        ...(input.cursor
          ? {
              OR: [
                { createdAt: { lt: input.cursor.createdAt } },
                { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
              ],
            }
          : {}),
      },
      include: {
        booking: { select: { reference: true } },
        shipment: { select: { reference: true } },
        company: { select: { name: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map(mapBookingChange),
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async findBookingChangeRequestById(requestId: string): Promise<BookingChangeRequestView | null> {
    const prisma = getPrismaClient()
    const row = await prisma.bookingChangeRequest.findUnique({
      where: { id: requestId },
      include: {
        booking: { select: { reference: true } },
        shipment: { select: { reference: true } },
        company: { select: { name: true } },
      },
    })
    return row ? mapBookingChange(row) : null
  }

  async createBookingChangeRequestAtomic(input: {
    readonly bookingId: string
    readonly type: BookingChangeType
    readonly requestedPickupDate: Date | null
    readonly requestedDestination: string | null
    readonly reason: string
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{
    readonly changeRequest: BookingChangeRequestView
    readonly idempotentReplay: boolean
  }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `booking_change.create:${input.bookingId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<BookingChangeRequestView>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          return { changeRequest: cached, idempotentReplay: true }
        }
      }

      const locked = await tx.$queryRaw<
        Array<{ id: string; reference: string; company_id: string; status: BookingStatus }>
      >`
        SELECT id, reference, company_id, status
        FROM bookings
        WHERE id = ${input.bookingId}::uuid
        FOR UPDATE
      `
      const bookingRow = locked[0]
      if (!bookingRow) throw new NotFoundError("Booking not found.")

      const shipment = await tx.shipment.findUnique({
        where: { bookingId: bookingRow.id },
        select: { id: true, status: true },
      })
      assertBookingChangeAllowed(bookingRow.status, shipment?.status)

      const existingPending = await tx.bookingChangeRequest.findFirst({
        where: {
          bookingId: bookingRow.id,
          status: "pending_review",
        },
      })
      if (existingPending) {
        throw new ConflictError(
          "This booking already has a change request pending operations review.",
          "booking_change_pending",
        )
      }

      const created = await tx.bookingChangeRequest.create({
        data: {
          reference: generateFulfilmentReference("BR"),
          bookingId: bookingRow.id,
          shipmentId: shipment?.id ?? null,
          companyId: bookingRow.company_id,
          type: input.type,
          status: "pending_review",
          requestedPickupDate: input.requestedPickupDate,
          requestedDestination: input.requestedDestination,
          reason: input.reason,
          requestedById: input.actorId,
        },
        include: {
          booking: { select: { reference: true } },
          shipment: { select: { reference: true } },
          company: { select: { name: true } },
        },
      })

      const dedupeKey = `booking_change_pending:${bookingRow.id}`
      await tx.exceptionItem.upsert({
        where: { activeDedupeKey: dedupeKey },
        create: {
          companyId: bookingRow.company_id,
          bookingId: bookingRow.id,
          shipmentId: shipment?.id ?? null,
          exceptionType: "booking_change_pending",
          activeDedupeKey: dedupeKey,
          reason: `${input.type === "cancellation" ? "Cancellation" : "Amendment"} requested on ${bookingRow.reference}: ${input.reason}`,
          status: "open",
          nextAction: "Review booking change request and confirm carrier feasibility.",
        },
        update: {},
      })

      await tx.auditEvent.create({
        data: {
          companyId: bookingRow.company_id,
          actorId: input.actorId,
          action: "fulfilment.booking_change_requested",
          resourceType: "booking_change_request",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: { bookingId: bookingRow.id, type: input.type },
        },
      })

      const view = mapBookingChange(created)
      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 201,
          responseBody: view,
          now,
        })
      }

      return { changeRequest: view, idempotentReplay: false }
    })
  }

  async decideBookingChangeRequestAtomic(input: {
    readonly changeRequestId: string
    readonly decision: "approved" | "declined"
    readonly decisionReason: string
    readonly carrierOutcome: string | null
    readonly actorId: string
    readonly idempotencyKey: string | null
    readonly requestHash: string | null
    readonly requestId: string
  }): Promise<{
    readonly changeRequest: BookingChangeRequestView
    readonly idempotentReplay: boolean
  }> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      let scopeKey: string | null = null
      if (input.idempotencyKey && input.requestHash) {
        scopeKey = `booking_change.decide:${input.changeRequestId}:${input.idempotencyKey}`
        const cached = await lockAndCheckIdempotency<BookingChangeRequestView>(
          tx,
          scopeKey,
          input.requestHash,
          now,
        )
        if (cached) {
          return { changeRequest: cached, idempotentReplay: true }
        }
      }

      const lockedReq = await tx.$queryRaw<
        Array<{
          id: string
          booking_id: string
          shipment_id: string | null
          company_id: string
          type: BookingChangeType
          status: BookingChangeStatus
          requested_pickup_date: Date | null
          requested_destination: string | null
        }>
      >`
        SELECT id, booking_id, shipment_id, company_id, type, status, requested_pickup_date, requested_destination
        FROM booking_change_requests
        WHERE id = ${input.changeRequestId}::uuid
        FOR UPDATE
      `
      const reqRow = lockedReq[0]
      if (!reqRow) throw new NotFoundError("Booking change request not found.")
      if (reqRow.status !== "pending_review") {
        throw new ConflictError(
          "This booking change request has already been decided.",
          "booking_change_already_decided",
        )
      }

      const lockedBooking = await tx.$queryRaw<Array<{ id: string; status: BookingStatus }>>`
        SELECT id, status FROM bookings WHERE id = ${reqRow.booking_id}::uuid FOR UPDATE
      `
      const bookingRow = lockedBooking[0]
      if (!bookingRow) throw new NotFoundError("Associated booking not found.")

      if (input.decision === "approved") {
        const shipment = reqRow.shipment_id
          ? await tx.shipment.findUnique({ where: { id: reqRow.shipment_id } })
          : await tx.shipment.findUnique({ where: { bookingId: bookingRow.id } })

        assertBookingChangeAllowed(bookingRow.status, shipment?.status)

        if (reqRow.type === "cancellation") {
          await tx.booking.update({
            where: { id: bookingRow.id },
            data: { status: "cancelled", cancelledAt: now },
          })
          if (shipment) {
            await tx.shipment.update({
              where: { id: shipment.id },
              data: {
                status: "cancelled",
                cancelledAt: now,
                lastMilestoneAt: now,
                nextMilestone: "Cancelled by approved request",
              },
            })
            await tx.shipmentEvent.create({
              data: {
                shipmentId: shipment.id,
                status: "cancelled",
                title: "Shipment cancelled",
                notes: input.decisionReason,
                occurredAt: now,
                recordedAt: now,
                recordedById: input.actorId,
              },
            })
            await tx.pickup.updateMany({
              where: {
                shipmentId: shipment.id,
                status: { in: ["requested", "scheduled"] },
              },
              data: { status: "cancelled", updatedById: input.actorId },
            })
          }
        } else {
          await tx.booking.update({
            where: { id: bookingRow.id },
            data: {
              ...(reqRow.requested_destination
                ? { destination: reqRow.requested_destination }
                : {}),
              ...(reqRow.requested_pickup_date
                ? { preferredCollectionDate: reqRow.requested_pickup_date }
                : {}),
            },
          })
          if (shipment) {
            await tx.shipment.update({
              where: { id: shipment.id },
              data: {
                ...(reqRow.requested_destination
                  ? { destination: reqRow.requested_destination }
                  : {}),
              },
            })
            await tx.shipmentEvent.create({
              data: {
                shipmentId: shipment.id,
                status: shipment.status,
                title: "Booking amendment applied",
                notes: input.decisionReason,
                occurredAt: now,
                recordedAt: now,
                recordedById: input.actorId,
              },
            })
            if (reqRow.requested_pickup_date) {
              await tx.pickup.updateMany({
                where: {
                  shipmentId: shipment.id,
                  status: { in: ["requested", "scheduled"] },
                },
                data: {
                  scheduledDate: reqRow.requested_pickup_date,
                  updatedById: input.actorId,
                },
              })
            }
          }
        }
      }

      const updatedReq = await tx.bookingChangeRequest.update({
        where: { id: reqRow.id },
        data: {
          status: input.decision,
          decisionReason: input.decisionReason,
          carrierOutcome: input.carrierOutcome,
          decidedById: input.actorId,
          decidedAt: now,
        },
        include: {
          booking: { select: { reference: true } },
          shipment: { select: { reference: true } },
          company: { select: { name: true } },
        },
      })

      await tx.exceptionItem.updateMany({
        where: {
          bookingId: reqRow.booking_id,
          exceptionType:
            input.decision === "approved" && reqRow.type === "cancellation"
              ? { in: ["booking_change_pending", "overdue_carrier_confirmation"] }
              : "booking_change_pending",
          status: { in: ["open", "in_progress"] },
        },
        data: {
          status: "resolved",
          activeDedupeKey: null,
          resolvedById: input.actorId,
          resolvedAt: now,
        },
      })

      const contact = await resolveActiveCompanyEmailAndRecipients(tx, reqRow.company_id)
      await createInAppNotificationsForCompany(tx, {
        companyId: reqRow.company_id,
        userIds: contact.memberUserIds,
        title: `Booking ${reqRow.type} ${input.decision}`,
        body: input.decisionReason,
        resourceType: "booking",
        resourceId: reqRow.booking_id,
        reference: updatedReq.reference,
      })

      await tx.outboxEvent.create({
        data: {
          eventType: FULFILMENT_EVENT_TYPES.NOTIFY_BOOKING_CHANGE_DECIDED,
          aggregateType: "booking_change_request",
          aggregateId: updatedReq.id,
          payload: {
            changeRequestReference: updatedReq.reference,
            bookingReference: updatedReq.booking.reference,
            type: updatedReq.type,
            decision: input.decision,
            decisionReason: input.decisionReason,
            carrierOutcome: input.carrierOutcome,
            customerEmail: contact.primaryRecipientEmail,
            companyName: contact.companyName,
          },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: reqRow.company_id,
          actorId: input.actorId,
          action: "fulfilment.booking_change_decided",
          resourceType: "booking_change_request",
          resourceId: updatedReq.id,
          requestId: input.requestId,
          metadata: { decision: input.decision, decisionReason: input.decisionReason },
        },
      })

      const view = mapBookingChange(updatedReq)
      if (scopeKey && input.requestHash) {
        await saveIdempotencyResult(tx, {
          scopeKey,
          requestHash: input.requestHash,
          statusCode: 200,
          responseBody: view,
          now,
        })
      }

      return { changeRequest: view, idempotentReplay: false }
    })
  }

  async listAddressesForCompanies(companyIds: readonly string[]): Promise<readonly AddressView[]> {
    if (companyIds.length === 0) return []
    const prisma = getPrismaClient()
    return prisma.address.findMany({
      where: {
        companyId: { in: [...companyIds] },
        deletedAt: null,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })
  }

  async listAddressesForCompaniesPage(input: {
    readonly companyIds: readonly string[]
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly AddressView[]; readonly nextCursor: string | null }> {
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }
    const prisma = getPrismaClient()
    const rows = await prisma.address.findMany({
      where: {
        AND: [
          { companyId: { in: [...input.companyIds] }, deletedAt: null },
          ...(input.cursor
            ? [
                {
                  OR: [
                    { createdAt: { lt: input.cursor.createdAt } },
                    { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async findAddressById(addressId: string): Promise<AddressView | null> {
    const prisma = getPrismaClient()
    return prisma.address.findFirst({
      where: { id: addressId, deletedAt: null },
    })
  }

  async createAddressAtomic(input: {
    readonly companyId: string
    readonly label: string
    readonly companyName: string
    readonly contactName: string
    readonly streetLine1: string
    readonly city: string
    readonly postalCode: string | null
    readonly country: string
    readonly phone: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<AddressView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const created = await tx.address.create({
        data: {
          companyId: input.companyId,
          label: input.label,
          companyName: input.companyName,
          contactName: input.contactName,
          streetLine1: input.streetLine1,
          city: input.city,
          postalCode: input.postalCode,
          country: input.country,
          phone: input.phone,
        },
      })
      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "fulfilment.address_created",
          resourceType: "address",
          resourceId: created.id,
          requestId: input.requestId,
        },
      })
      return created
    })
  }

  async updateAddressAtomic(input: {
    readonly addressId: string
    readonly label?: string
    readonly companyName?: string
    readonly contactName?: string
    readonly streetLine1?: string
    readonly city?: string
    readonly postalCode?: string | null
    readonly country?: string
    readonly phone?: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<AddressView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.address.findFirst({
        where: { id: input.addressId, deletedAt: null },
      })
      if (!existing) throw new NotFoundError("Saved address not found.")
      const updated = await tx.address.update({
        where: { id: existing.id },
        data: {
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.companyName !== undefined ? { companyName: input.companyName } : {}),
          ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
          ...(input.streetLine1 !== undefined ? { streetLine1: input.streetLine1 } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
          ...(input.country !== undefined ? { country: input.country } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
        },
      })
      await tx.auditEvent.create({
        data: {
          companyId: existing.companyId,
          actorId: input.actorId,
          action: "fulfilment.address_updated",
          resourceType: "address",
          resourceId: existing.id,
          requestId: input.requestId,
        },
      })
      return updated
    })
  }

  async deleteAddressAtomic(input: {
    readonly addressId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void> {
    const prisma = getPrismaClient()
    const now = new Date()
    await prisma.$transaction(async (tx) => {
      const existing = await tx.address.findFirst({
        where: { id: input.addressId, deletedAt: null },
      })
      if (!existing) throw new NotFoundError("Saved address not found.")
      await tx.address.update({
        where: { id: existing.id },
        data: { deletedAt: now },
      })
      await tx.auditEvent.create({
        data: {
          companyId: existing.companyId,
          actorId: input.actorId,
          action: "fulfilment.address_deleted",
          resourceType: "address",
          resourceId: existing.id,
          requestId: input.requestId,
        },
      })
    })
  }

  async listNotificationsForUser(input: {
    readonly userId: string
    readonly unreadOnly?: boolean
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{
    readonly items: readonly NotificationView[]
    readonly unreadCount: number
    readonly nextCursor: string | null
  }> {
    const prisma = getPrismaClient()
    const [rows, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: {
          userId: input.userId,
          ...(input.unreadOnly ? { readAt: null } : {}),
          ...(input.cursor
            ? {
                OR: [
                  { createdAt: { lt: input.cursor.createdAt } },
                  { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: input.limit + 1,
      }),
      prisma.notification.count({
        where: { userId: input.userId, readAt: null },
      }),
    ])

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows,
      unreadCount,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async markNotificationsReadAtomic(input: {
    readonly userId: string
    readonly notificationIds?: readonly string[]
    readonly before?: Date
  }): Promise<{ readonly updatedCount: number }> {
    const prisma = getPrismaClient()
    const now = new Date()
    const result = await prisma.notification.updateMany({
      where: {
        userId: input.userId,
        readAt: null,
        ...(input.notificationIds && input.notificationIds.length > 0
          ? { id: { in: [...input.notificationIds] } }
          : {}),
        ...(input.before ? { createdAt: { lte: input.before } } : {}),
      },
      data: { readAt: now },
    })
    return { updatedCount: result.count }
  }

  async listCarriers(status?: CarrierStatus): Promise<readonly CarrierView[]> {
    const prisma = getPrismaClient()
    return prisma.carrier.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ name: "asc" }],
    })
  }

  async listCarriersPage(input: {
    readonly status?: CarrierStatus
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly CarrierView[]; readonly nextCursor: string | null }> {
    const prisma = getPrismaClient()
    const rows = await prisma.carrier.findMany({
      where: {
        AND: [
          ...(input.status ? [{ status: input.status }] : []),
          ...(input.cursor
            ? [
                {
                  OR: [
                    { createdAt: { gt: input.cursor.createdAt } },
                    { createdAt: input.cursor.createdAt, id: { gt: input.cursor.id } },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async findCarrierById(carrierId: string): Promise<CarrierView | null> {
    const prisma = getPrismaClient()
    return prisma.carrier.findUnique({ where: { id: carrierId } })
  }

  async createCarrierAtomic(input: {
    readonly name: string
    readonly service: string
    readonly contactEmail: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<CarrierView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const created = await tx.carrier.create({
        data: {
          name: input.name,
          service: input.service,
          contactEmail: input.contactEmail,
          status: "active",
        },
      })
      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "fulfilment.carrier_created",
          resourceType: "carrier",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: { name: created.name, service: created.service },
        },
      })
      return created
    })
  }

  async updateCarrierAtomic(input: {
    readonly carrierId: string
    readonly name?: string
    readonly service?: string
    readonly contactEmail?: string | null
    readonly status?: CarrierStatus
    readonly actorId: string
    readonly requestId: string
  }): Promise<CarrierView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.carrier.findUnique({ where: { id: input.carrierId } })
      if (!existing) throw new NotFoundError("Carrier not found.")
      const updated = await tx.carrier.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.service !== undefined ? { service: input.service } : {}),
          ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      })
      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "fulfilment.carrier_updated",
          resourceType: "carrier",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: { status: updated.status },
        },
      })
      return updated
    })
  }

  async listExceptionItems(input: {
    readonly companyIds: readonly string[]
    readonly status?: ExceptionStatus
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{
    readonly items: readonly ExceptionItemView[]
    readonly nextCursor: string | null
  }> {
    if (input.companyIds.length === 0) return { items: [], nextCursor: null }
    const prisma = getPrismaClient()
    const rows = await prisma.exceptionItem.findMany({
      where: {
        companyId: { in: [...input.companyIds] },
        ...(input.status ? { status: input.status } : {}),
        ...(input.cursor
          ? {
              OR: [
                { createdAt: { lt: input.cursor.createdAt } },
                { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
              ],
            }
          : {}),
      },
      include: {
        company: { select: { name: true } },
        booking: { select: { reference: true } },
        shipment: { select: { reference: true } },
        ownerStaff: { select: { name: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map(mapException),
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    }
  }

  async detectOverdueCarrierConfirmationsAtomic(
    input: {
      readonly companyIds?: readonly string[]
      readonly olderThanMinutes?: number
      readonly now?: Date
    } = {},
  ): Promise<number> {
    return detectOverdueCarrierConfirmationsPg(input)
  }

  async createExceptionItemAtomic(input: {
    readonly companyId: string
    readonly bookingId?: string
    readonly shipmentId?: string
    readonly exceptionType: ExceptionType
    readonly reason: string
    readonly dueAt: Date | null
    readonly nextAction: string | null
    readonly lastCustomerUpdate: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<{ readonly item: ExceptionItemView; readonly deduplicated: boolean }> {
    const prisma = getPrismaClient()
    const targetKey = input.shipmentId ?? input.bookingId
    if (!targetKey) {
      throw new ValidationError("Provide a bookingId or shipmentId for the exception item.")
    }
    const dedupeKey = `${input.exceptionType}:${targetKey}`

    return prisma.$transaction(async (tx) => {
      if (input.bookingId) {
        const booking = await tx.booking.findUnique({
          where: { id: input.bookingId },
          select: { id: true, companyId: true },
        })
        if (!booking) {
          throw new NotFoundError("Referenced booking not found.")
        }
        if (booking.companyId !== input.companyId) {
          throw new ValidationError("Booking does not belong to the specified company.")
        }
      }

      if (input.shipmentId) {
        const shipment = await tx.shipment.findUnique({
          where: { id: input.shipmentId },
          select: {
            id: true,
            companyId: true,
            parties: { where: { active: true }, select: { companyId: true } },
          },
        })
        if (!shipment) {
          throw new NotFoundError("Referenced shipment not found.")
        }
        const belongsToCompany =
          shipment.companyId === input.companyId ||
          shipment.parties.some((party) => party.companyId === input.companyId)
        if (!belongsToCompany) {
          throw new ValidationError("Shipment does not belong to the specified company.")
        }
      }

      const existing = await tx.exceptionItem.findUnique({
        where: { activeDedupeKey: dedupeKey },
        include: {
          company: { select: { name: true } },
          booking: { select: { reference: true } },
          shipment: { select: { reference: true } },
          ownerStaff: { select: { name: true } },
        },
      })
      if (existing) {
        return { item: mapException(existing), deduplicated: true }
      }

      const created = await tx.exceptionItem.create({
        data: {
          companyId: input.companyId,
          bookingId: input.bookingId ?? null,
          shipmentId: input.shipmentId ?? null,
          exceptionType: input.exceptionType,
          activeDedupeKey: dedupeKey,
          reason: input.reason,
          status: "open",
          ownerStaffId: input.actorId,
          dueAt: input.dueAt,
          nextAction: input.nextAction,
          lastCustomerUpdate: input.lastCustomerUpdate,
        },
        include: {
          company: { select: { name: true } },
          booking: { select: { reference: true } },
          shipment: { select: { reference: true } },
          ownerStaff: { select: { name: true } },
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "fulfilment.exception_opened",
          resourceType: "exception_item",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: { exceptionType: input.exceptionType, dedupeKey },
        },
      })

      return { item: mapException(created), deduplicated: false }
    })
  }

  async updateExceptionItemAtomic(input: {
    readonly exceptionId: string
    readonly allowedCompanyIds: readonly string[]
    readonly status?: ExceptionStatus
    readonly ownerStaffId?: string | null
    readonly dueAt?: Date | null
    readonly nextAction?: string | null
    readonly lastCustomerUpdate?: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<ExceptionItemView> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const existing = await tx.exceptionItem.findUnique({ where: { id: input.exceptionId } })
      if (!existing) throw new NotFoundError("Exception item not found.")
      if (!input.allowedCompanyIds.includes(existing.companyId)) {
        throw new AuthorizationError("You are not assigned to this customer company.")
      }

      if (input.ownerStaffId !== undefined && input.ownerStaffId !== null) {
        const ownerUser = await tx.user.findUnique({
          where: { id: input.ownerStaffId },
          select: { id: true, staffRole: true, deletedAt: true },
        })
        if (!ownerUser || ownerUser.deletedAt !== null || ownerUser.staffRole !== "operations") {
          throw new ValidationError("Exception owner must be an active operations staff user.", {
            ownerStaffId: ["Select an active operations staff member."],
          })
        }
        const assigned = await tx.staffAssignment.findUnique({
          where: {
            userId_companyId: { userId: input.ownerStaffId, companyId: existing.companyId },
          },
          select: { id: true },
        })
        if (!assigned) {
          throw new ValidationError(
            "Selected operations staff member is not assigned to this customer company.",
            { ownerStaffId: ["Operations user must be assigned to this company."] },
          )
        }
      }

      const isResolving = input.status === "resolved"
      const isReopening =
        input.status !== undefined && input.status !== "resolved" && existing.status === "resolved"
      const targetKey = existing.shipmentId ?? existing.bookingId
      const reopenedDedupeKey =
        isReopening && targetKey
          ? (existing.activeDedupeKey ?? `${existing.exceptionType}:${targetKey}`)
          : undefined

      let updated
      try {
        updated = await tx.exceptionItem.update({
          where: { id: existing.id },
          data: {
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.ownerStaffId !== undefined ? { ownerStaffId: input.ownerStaffId } : {}),
            ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
            ...(input.nextAction !== undefined ? { nextAction: input.nextAction } : {}),
            ...(input.lastCustomerUpdate !== undefined
              ? { lastCustomerUpdate: input.lastCustomerUpdate }
              : {}),
            ...(isResolving
              ? {
                  activeDedupeKey: null,
                  resolvedById: input.actorId,
                  resolvedAt: now,
                }
              : isReopening
                ? {
                    activeDedupeKey: reopenedDedupeKey,
                    resolvedById: null,
                    resolvedAt: null,
                  }
                : {}),
          },
          include: {
            company: { select: { name: true } },
            booking: { select: { reference: true } },
            shipment: { select: { reference: true } },
            ownerStaff: { select: { name: true } },
          },
        })
      } catch (error) {
        if ((error as { code?: string })?.code === "P2002") {
          throw new ConflictError(
            "An active exception of this type already exists for this record.",
            "exception_duplicate",
          )
        }
        throw error
      }

      await tx.auditEvent.create({
        data: {
          companyId: existing.companyId,
          actorId: input.actorId,
          action: "fulfilment.exception_updated",
          resourceType: "exception_item",
          resourceId: existing.id,
          requestId: input.requestId,
          metadata: { status: updated.status },
        },
      })

      return mapException(updated)
    })
  }

  async getFulfilmentOverviewForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly userId: string
    readonly isStaff: boolean
  }): Promise<{
    readonly totalShipments: number
    readonly activeShipments: number
    readonly deliveredShipments: number
    readonly openPickups: number
    readonly pendingBookingChanges: number
    readonly openExceptions: number
    readonly unreadNotifications: number
    readonly recentShipments: readonly ShipmentInternal[]
  }> {
    const prisma = getPrismaClient()
    const unreadNotifications = await prisma.notification.count({
      where: { userId: input.userId, readAt: null },
    })

    if (input.companyIds.length === 0) {
      return {
        totalShipments: 0,
        activeShipments: 0,
        deliveredShipments: 0,
        openPickups: 0,
        pendingBookingChanges: 0,
        openExceptions: 0,
        unreadNotifications,
        recentShipments: [],
      }
    }

    const companyIds = [...input.companyIds]
    const shipmentWhere: Prisma.ShipmentWhereInput = input.isStaff
      ? {
          OR: [
            { companyId: { in: companyIds } },
            { parties: { some: { companyId: { in: companyIds }, active: true } } },
          ],
        }
      : {
          OR: [
            { parties: { some: { companyId: { in: companyIds }, active: true } } },
            {
              AND: [{ companyId: { in: companyIds } }, { parties: { none: { active: true } } }],
            },
          ],
        }

    const [
      totalShipments,
      activeShipments,
      deliveredShipments,
      openPickups,
      pendingBookingChanges,
      openExceptions,
      recentShipments,
    ] = await Promise.all([
      prisma.shipment.count({ where: shipmentWhere }),
      prisma.shipment.count({
        where: {
          AND: [
            shipmentWhere,
            { status: { in: ["booked", "awaiting_pickup", "in_transit", "customs_review"] } },
          ],
        },
      }),
      prisma.shipment.count({
        where: { AND: [shipmentWhere, { status: "delivered" }] },
      }),
      prisma.pickup.count({
        where: {
          AND: [
            input.isStaff
              ? { companyId: { in: companyIds } }
              : {
                  shipment: {
                    OR: [
                      {
                        parties: {
                          some: { companyId: { in: companyIds }, role: "sender", active: true },
                        },
                      },
                      {
                        AND: [
                          { companyId: { in: companyIds } },
                          { parties: { none: { active: true } } },
                        ],
                      },
                    ],
                  },
                },
            { status: { in: ["requested", "scheduled"] } },
          ],
        },
      }),
      prisma.bookingChangeRequest.count({
        where: { companyId: { in: companyIds }, status: "pending_review" },
      }),
      input.isStaff
        ? prisma.exceptionItem.count({
            where: { companyId: { in: companyIds }, status: { in: ["open", "in_progress"] } },
          })
        : Promise.resolve(0),
      prisma.shipment.findMany({
        where: shipmentWhere,
        include: shipmentInclude,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 6,
      }),
    ])

    return {
      totalShipments,
      activeShipments,
      deliveredShipments,
      openPickups,
      pendingBookingChanges,
      openExceptions,
      unreadNotifications,
      recentShipments: recentShipments.map(mapShipment),
    }
  }
}
