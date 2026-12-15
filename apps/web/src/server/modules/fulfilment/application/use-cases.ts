import { createHash } from "node:crypto"

import {
  type ActorSessionContext,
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
  type AddressSnapshot,
  type AddressView,
  assertBookingCustomerWriteAccess,
  assertBookingOperationsWriteAccess,
  assertBookingReadAccess,
  assertCarrierManagerActor,
  assertOperationsActor,
  type BookingChangeRequestView,
  type BookingChangeStatus,
  type BookingChangeType,
  type BookingStatus,
  type BookingView,
  type CargoInvoiceView,
  type CarrierStatus,
  type CarrierView,
  type DeliveryCondition,
  type DeliveryView,
  type ExceptionItemView,
  type ExceptionStatus,
  type ExceptionType,
  type IntakeCondition,
  type NotificationView,
  type PickupStatus,
  type PickupView,
  projectBookingForActor,
  projectPublicTracking,
  projectShipmentForActor,
  type PublicTrackingView,
  resolveShipmentAccess,
  type ShipmentPartyRole,
  type ShipmentStatus,
  type ShipmentView,
} from "../domain/fulfilment"
import type {
  CarrierBookingGateway,
  ConfirmBookingResult,
  FulfilmentListCursor,
  FulfilmentRepository,
  RecordDeliveryResult,
} from "./ports"

function decodeCursor(rawCursor: string): FulfilmentListCursor {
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
      throw new Error("Invalid cursor date")
    }
    return { createdAt, id: parsed.id }
  } catch {
    throw new ValidationError("Invalid pagination cursor.")
  }
}

function parseDateInput(raw: string, fieldName: string): Date {
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError(`Enter a valid ${fieldName}.`, {
      [fieldName]: ["Enter a valid date or timestamp."],
    })
  }
  return parsed
}

function parseOptionalDate(
  raw: string | null | undefined,
  fieldName: string,
): Date | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw.trim().length === 0) return null
  return parseDateInput(raw, fieldName)
}

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex")
}

function resolveActorScopedCompanies(actor: ActorSessionContext | null): {
  readonly assured: ActorSessionContext
  readonly isStaff: boolean
  readonly companyIds: readonly string[]
  readonly activeCompanyId: string | null
} {
  const assured = assertSessionAssured(actor)
  if (isStaffRole(assured.staffRole)) {
    if (assured.staffRole !== "operations" && assured.staffRole !== "finance") {
      throw new AuthorizationError("Assigned operations or finance staff permission is required.")
    }
    return {
      assured,
      isStaff: true,
      companyIds: assured.staffAssignedCompanyIds,
      activeCompanyId: null,
    }
  }

  const activeMemberships = assured.memberships.filter((m) => m.status === "active")
  const firstMembership = activeMemberships[0]
  if (!firstMembership) {
    throw new AuthorizationError(
      "Complete business onboarding before accessing fulfilment records.",
    )
  }

  const activeCompanyId =
    assured.activeCompanyId &&
    activeMemberships.some((m) => m.companyId === assured.activeCompanyId)
      ? assured.activeCompanyId
      : firstMembership.companyId

  return {
    assured,
    isStaff: false,
    companyIds: [activeCompanyId],
    activeCompanyId,
  }
}

export async function lookupPublicShipmentTracking(
  repo: FulfilmentRepository,
  reference: string,
): Promise<PublicTrackingView> {
  const shipment = await repo.findShipmentByPublicReference(reference.trim().toUpperCase())
  if (!shipment) {
    throw new NotFoundError("No shipment found for that tracking reference.")
  }
  return projectPublicTracking(shipment)
}

export async function listBookingsForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly status?: BookingStatus
    readonly search?: string
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly BookingView[]; readonly nextCursor: string | null }> {
  const scope = resolveActorScopedCompanies(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  const result = await repo.listBookingsForCompanies({
    companyIds: scope.companyIds,
    status: options.status,
    search: options.search?.trim() || undefined,
    limit,
    cursor,
  })
  return {
    items: result.items.map((item) => projectBookingForActor(item, scope.assured)),
    nextCursor: result.nextCursor,
  }
}

export async function getBookingForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  bookingId: string,
): Promise<BookingView> {
  const assured = assertSessionAssured(actor)
  const booking = await repo.findBookingById(bookingId)
  if (!booking) {
    throw new NotFoundError("Booking not found.")
  }
  assertBookingReadAccess(assured, booking.companyId)
  return projectBookingForActor(booking, assured)
}

export async function updateBookingDetailsForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  bookingId: string,
  input: {
    readonly contactName?: string
    readonly contactEmail?: string
    readonly contactPhone?: string | null
    readonly preferredCollectionDate?: string | null
    readonly handlingInstructions?: string | null
    readonly collectionAddressId?: string
    readonly deliveryAddressId?: string
    readonly collectionAddress?: AddressSnapshot
    readonly deliveryAddress?: AddressSnapshot
    readonly agreedSellingMinor?: number
    readonly estimatedCostMinor?: number
    readonly requestId: string
  },
): Promise<BookingView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findBookingById(bookingId)
  if (!existing) {
    throw new NotFoundError("Booking not found.")
  }

  const hasPricingUpdate =
    input.agreedSellingMinor !== undefined || input.estimatedCostMinor !== undefined
  let isStaffReprice = false
  if (isStaffRole(assured.staffRole)) {
    assertBookingOperationsWriteAccess(assured, existing.companyId)
    if (
      existing.replacesBookingId === null ||
      existing.status !== "awaiting_carrier_confirmation"
    ) {
      throw new ConflictError(
        "Operations staff can only reprice unconfirmed replacement bookings.",
        "replacement_reprice_not_allowed",
      )
    }
    isStaffReprice = true
  } else {
    if (hasPricingUpdate) {
      throw new AuthorizationError("Only operations staff can reprice a replacement booking.")
    }
    assertBookingCustomerWriteAccess(assured, existing.companyId)
  }

  const updated = await repo.updateBookingDetailsAtomic({
    bookingId,
    actorId: assured.userId,
    contactName: input.contactName,
    contactEmail: input.contactEmail,
    contactPhone: input.contactPhone,
    preferredCollectionDate: parseOptionalDate(
      input.preferredCollectionDate,
      "preferredCollectionDate",
    ),
    handlingInstructions: input.handlingInstructions,
    collectionAddressId: input.collectionAddressId,
    deliveryAddressId: input.deliveryAddressId,
    collectionAddress: input.collectionAddress,
    deliveryAddress: input.deliveryAddress,
    agreedSellingMinor: input.agreedSellingMinor,
    estimatedCostMinor: input.estimatedCostMinor,
    isStaffReprice,
    requestId: input.requestId,
  })

  return projectBookingForActor(updated, assured)
}

export async function confirmBookingForStaff(
  repo: FulfilmentRepository,
  carrierGateway: CarrierBookingGateway,
  actor: ActorSessionContext | null,
  bookingId: string,
  input: {
    readonly carrierId: string
    readonly carrierReference: string
    readonly estimatedArrivalAt?: string | null
    readonly nextMilestone?: string | null
    readonly notes?: string | null
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<ConfirmBookingResult> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findBookingById(bookingId)
  if (!existing) {
    throw new NotFoundError("Booking not found.")
  }
  const ops = assertBookingOperationsWriteAccess(assured, existing.companyId)

  const estimatedArrivalAt =
    parseOptionalDate(input.estimatedArrivalAt, "estimatedArrivalAt") ?? null

  const cleanKey = input.idempotencyKey?.trim() || null
  const requestHash = cleanKey
    ? hashPayload({
        bookingId,
        carrierId: input.carrierId,
        carrierReference: input.carrierReference.trim(),
        estimatedArrivalAt: estimatedArrivalAt?.toISOString() ?? null,
        nextMilestone: input.nextMilestone ?? null,
      })
    : null

  if (existing.status === "confirmed" && existing.shipmentId) {
    return repo.confirmBookingAtomic({
      bookingId,
      carrierId: input.carrierId,
      carrierReference: input.carrierReference.trim(),
      estimatedArrivalAt,
      nextMilestone: input.nextMilestone?.trim() || null,
      notes: input.notes?.trim() || null,
      actorId: ops.userId,
      idempotencyKey: cleanKey,
      requestHash,
      requestId: input.requestId,
    })
  }

  const carrier = await repo.findCarrierById(input.carrierId)
  if (!carrier) {
    throw new NotFoundError("Selected carrier was not found.")
  }
  if (carrier.status !== "active") {
    throw new ValidationError("Select an active carrier.", {
      carrierId: ["Paused carriers cannot be assigned to new bookings."],
    })
  }

  await carrierGateway.confirmManualReservation({
    bookingId: existing.id,
    bookingReference: existing.reference,
    carrierId: carrier.id,
    carrierName: carrier.name,
    carrierReference: input.carrierReference.trim(),
    origin: existing.origin,
    destination: existing.destination,
    service: existing.service,
  })

  return repo.confirmBookingAtomic({
    bookingId,
    carrierId: carrier.id,
    carrierReference: input.carrierReference.trim(),
    estimatedArrivalAt,
    nextMilestone: input.nextMilestone?.trim() || null,
    notes: input.notes?.trim() || null,
    actorId: ops.userId,
    idempotencyKey: cleanKey,
    requestHash,
    requestId: input.requestId,
  })
}

export async function rejectBookingForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  bookingId: string,
  input: {
    readonly reason: string
    readonly requestId: string
  },
): Promise<BookingView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findBookingById(bookingId)
  if (!existing) {
    throw new NotFoundError("Booking not found.")
  }
  const ops = assertBookingOperationsWriteAccess(assured, existing.companyId)

  const updated = await repo.rejectBookingAtomic({
    bookingId,
    reason: input.reason.trim(),
    actorId: ops.userId,
    requestId: input.requestId,
  })
  return projectBookingForActor(updated, assured)
}

export async function listShipmentsForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly status?: ShipmentStatus
    readonly search?: string
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly ShipmentView[]; readonly nextCursor: string | null }> {
  const scope = resolveActorScopedCompanies(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  const result = await repo.listShipmentsForActor({
    companyIds: scope.companyIds,
    isStaff: scope.isStaff,
    status: options.status,
    search: options.search?.trim() || undefined,
    limit,
    cursor,
  })
  return {
    items: result.items.map((item) => projectShipmentForActor(item, scope.assured)),
    nextCursor: result.nextCursor,
  }
}

export async function getShipmentForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  shipmentId: string,
): Promise<ShipmentView> {
  const assured = assertSessionAssured(actor)
  const shipment = await repo.findShipmentById(shipmentId)
  if (!shipment) {
    throw new NotFoundError("Shipment not found.")
  }
  return projectShipmentForActor(shipment, assured)
}

export async function recordShipmentEventForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  shipmentId: string,
  input: {
    readonly status: ShipmentStatus
    readonly title: string
    readonly location?: string | null
    readonly notes?: string | null
    readonly internalNote?: string | null
    readonly nextMilestone?: string | null
    readonly estimatedArrivalAt?: string | null
    readonly occurredAt?: string
    readonly externalEventId?: string | null
    readonly requestId: string
  },
): Promise<ShipmentView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findShipmentById(shipmentId)
  if (!existing) {
    throw new NotFoundError("Shipment not found.")
  }
  const ops = assertBookingOperationsWriteAccess(assured, existing.companyId)

  const occurredAt = input.occurredAt ? parseDateInput(input.occurredAt, "occurredAt") : new Date()
  const estimatedArrivalAt =
    parseOptionalDate(input.estimatedArrivalAt, "estimatedArrivalAt") ?? null

  const updated = await repo.recordShipmentEventAtomic({
    shipmentId,
    status: input.status,
    title: input.title.trim(),
    location: input.location?.trim() || null,
    notes: input.notes?.trim() || null,
    internalNote: input.internalNote?.trim() || null,
    nextMilestone: input.nextMilestone?.trim() || null,
    estimatedArrivalAt,
    occurredAt,
    externalEventId: input.externalEventId?.trim() || null,
    actorId: ops.userId,
    requestId: input.requestId,
  })

  return projectShipmentForActor(updated, assured)
}

export async function updateShipmentAssignmentForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  shipmentId: string,
  input: {
    readonly carrierId?: string | null
    readonly assignedStaffId?: string | null
    readonly estimatedArrivalAt?: string | null
    readonly nextMilestone?: string | null
    readonly parties?: readonly {
      readonly companyId: string
      readonly role: ShipmentPartyRole
      readonly active: boolean
    }[]
    readonly requestId: string
  },
): Promise<ShipmentView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findShipmentById(shipmentId)
  if (!existing) {
    throw new NotFoundError("Shipment not found.")
  }
  const ops = assertBookingOperationsWriteAccess(assured, existing.companyId)

  if (input.carrierId) {
    const carrier = await repo.findCarrierById(input.carrierId)
    if (!carrier) {
      throw new NotFoundError("Selected carrier not found.")
    }
    if (carrier.status !== "active") {
      throw new ValidationError("Select an active carrier.", {
        carrierId: ["Paused carriers cannot be assigned to shipments."],
      })
    }
  }

  const updated = await repo.updateShipmentAssignmentAtomic({
    shipmentId,
    carrierId: input.carrierId,
    assignedStaffId: input.assignedStaffId,
    estimatedArrivalAt: parseOptionalDate(input.estimatedArrivalAt, "estimatedArrivalAt"),
    nextMilestone: input.nextMilestone,
    parties: input.parties,
    actorId: ops.userId,
    requestId: input.requestId,
  })

  return projectShipmentForActor(updated, assured)
}

export async function createCargoInvoiceForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  shipmentId: string,
  input: {
    readonly declaredCartonCount: number
    readonly goodsSummary: string
    readonly declaredValueMinor: number
    readonly currency: string
    readonly submitImmediately: boolean
    readonly replacesInvoiceId?: string
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<{
  readonly cargoInvoice: CargoInvoiceView
  readonly replacementBookingId: string | null
  readonly replacementBookingReference: string | null
  readonly idempotentReplay: boolean
}> {
  const assured = assertSessionAssured(actor)
  const shipment = await repo.findShipmentById(shipmentId)
  if (!shipment) {
    throw new NotFoundError("Shipment not found.")
  }

  const access = resolveShipmentAccess(assured, shipment)
  if (access.kind === "customer" && !access.partyRoles.includes("sender")) {
    throw new AuthorizationError("Only the shipment sender can submit a cargo invoice.")
  }
  if (access.kind === "staff" && assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations staff permission is required.")
  }

  const actingCompanyId =
    access.kind === "customer"
      ? assured.activeCompanyId && findActiveMembership(assured, assured.activeCompanyId)
        ? assured.activeCompanyId
        : shipment.companyId
      : shipment.companyId

  const cleanKey = input.idempotencyKey?.trim() || null
  const requestHash = cleanKey
    ? hashPayload({
        shipmentId,
        declaredCartonCount: input.declaredCartonCount,
        goodsSummary: input.goodsSummary.trim(),
        declaredValueMinor: input.declaredValueMinor,
        currency: input.currency,
        submitImmediately: input.submitImmediately,
        replacesInvoiceId: input.replacesInvoiceId ?? null,
      })
    : null

  return repo.createCargoInvoiceAtomic({
    shipmentId,
    companyId: actingCompanyId,
    declaredCartonCount: input.declaredCartonCount,
    goodsSummary: input.goodsSummary.trim(),
    declaredValueMinor: input.declaredValueMinor,
    currency: input.currency,
    submitImmediately: input.submitImmediately,
    replacesInvoiceId: input.replacesInvoiceId,
    actorId: assured.userId,
    idempotencyKey: cleanKey,
    requestHash,
    requestId: input.requestId,
  })
}

export async function updateCargoInvoiceForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  shipmentId: string,
  invoiceId: string,
  input: {
    readonly declaredCartonCount?: number
    readonly goodsSummary?: string
    readonly declaredValueMinor?: number
    readonly currency?: string
    readonly submit?: boolean
    readonly requestId: string
  },
): Promise<CargoInvoiceView> {
  const assured = assertSessionAssured(actor)
  const shipment = await repo.findShipmentById(shipmentId)
  if (!shipment) {
    throw new NotFoundError("Shipment not found.")
  }

  const access = resolveShipmentAccess(assured, shipment)
  if (access.kind === "customer" && !access.partyRoles.includes("sender")) {
    throw new AuthorizationError("Only the shipment sender can update a cargo invoice.")
  }
  if (access.kind === "staff" && assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations staff permission is required.")
  }

  return repo.updateCargoInvoiceAtomic({
    shipmentId,
    invoiceId,
    declaredCartonCount: input.declaredCartonCount,
    goodsSummary: input.goodsSummary?.trim(),
    declaredValueMinor: input.declaredValueMinor,
    currency: input.currency,
    submit: input.submit,
    actorId: assured.userId,
    requestId: input.requestId,
  })
}

export async function recordIntakeInspectionForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  shipmentId: string,
  input: {
    readonly cargoInvoiceId: string
    readonly observedCartons: number
    readonly condition: IntakeCondition
    readonly reason?: string | null
    readonly evidenceNotes?: string | null
    readonly heldCartonsAction?: string | null
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<{
  readonly cargoInvoice: CargoInvoiceView
  readonly shipmentStatus: ShipmentStatus
  readonly idempotentReplay: boolean
}> {
  const assured = assertSessionAssured(actor)
  const shipment = await repo.findShipmentById(shipmentId)
  if (!shipment) {
    throw new NotFoundError("Shipment not found.")
  }
  const ops = assertBookingOperationsWriteAccess(assured, shipment.companyId)

  const cleanKey = input.idempotencyKey?.trim() || null
  const requestHash = cleanKey
    ? hashPayload({
        shipmentId,
        cargoInvoiceId: input.cargoInvoiceId,
        observedCartons: input.observedCartons,
        condition: input.condition,
        reason: input.reason ?? null,
        evidenceNotes: input.evidenceNotes ?? null,
        heldCartonsAction: input.heldCartonsAction ?? null,
      })
    : null

  return repo.recordIntakeInspectionAtomic({
    shipmentId,
    cargoInvoiceId: input.cargoInvoiceId,
    observedCartons: input.observedCartons,
    condition: input.condition,
    reason: input.reason?.trim() || null,
    evidenceNotes: input.evidenceNotes?.trim() || null,
    heldCartonsAction: input.heldCartonsAction?.trim() || null,
    actorId: ops.userId,
    idempotencyKey: cleanKey,
    requestHash,
    requestId: input.requestId,
  })
}

export async function listPickupsForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly status?: PickupStatus
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly PickupView[]; readonly nextCursor: string | null }> {
  const scope = resolveActorScopedCompanies(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  return repo.listPickupsForCompanies({
    companyIds: scope.companyIds,
    isStaff: scope.isStaff,
    status: options.status,
    limit,
    cursor,
  })
}

export async function getPickupForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  pickupId: string,
): Promise<PickupView> {
  const assured = assertSessionAssured(actor)
  const pickup = await repo.findPickupById(pickupId)
  if (!pickup) {
    throw new NotFoundError("Pickup not found.")
  }
  const shipment = await repo.findShipmentById(pickup.shipmentId)
  if (shipment) {
    const access = resolveShipmentAccess(assured, shipment)
    if (access.kind === "customer" && !access.partyRoles.includes("sender")) {
      throw new AuthorizationError("Only the shipment sender can view pickup schedules.")
    }
  } else {
    assertBookingReadAccess(assured, pickup.companyId)
  }
  return pickup
}

export async function createPickupForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly shipmentId: string
    readonly scheduledDate: string
    readonly windowLabel: string
    readonly timezone: string
    readonly addressId?: string
    readonly address?: AddressSnapshot
    readonly contactName: string
    readonly contactPhone?: string | null
    readonly instructions?: string | null
    readonly requestId: string
  },
): Promise<PickupView> {
  const assured = assertSessionAssured(actor)
  const shipment = await repo.findShipmentById(input.shipmentId)
  if (!shipment) {
    throw new NotFoundError("Shipment not found.")
  }

  const isStaff = isStaffAssignedToCompany(assured, shipment.companyId)
  if (isStaff && assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations permission is required to schedule pickups.")
  }
  if (!isStaff) {
    const access = resolveShipmentAccess(assured, shipment)
    if (!access.partyRoles.includes("sender")) {
      throw new AuthorizationError("Sender permission is required to request a pickup.")
    }
  }

  const scheduledDate = parseDateInput(input.scheduledDate, "scheduledDate")

  return repo.createPickupAtomic({
    shipmentId: shipment.id,
    scheduledDate,
    windowLabel: input.windowLabel.trim(),
    timezone: input.timezone.trim(),
    addressId: input.addressId,
    address: input.address,
    contactName: input.contactName.trim(),
    contactPhone: input.contactPhone?.trim() || null,
    instructions: input.instructions?.trim() || null,
    actorId: assured.userId,
    requestId: input.requestId,
  })
}

export async function updatePickupForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  pickupId: string,
  input: {
    readonly scheduledDate?: string
    readonly windowLabel?: string
    readonly timezone?: string
    readonly address?: AddressSnapshot
    readonly contactName?: string
    readonly contactPhone?: string | null
    readonly instructions?: string | null
    readonly status?: PickupStatus
    readonly requestId: string
  },
): Promise<PickupView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findPickupById(pickupId)
  if (!existing) {
    throw new NotFoundError("Pickup not found.")
  }

  const shipment = await repo.findShipmentById(existing.shipmentId)
  let role: "staff" | "customer"
  if (shipment) {
    const access = resolveShipmentAccess(assured, shipment)
    if (access.kind === "customer" && !access.partyRoles.includes("sender")) {
      throw new AuthorizationError("Only the shipment sender can update pickup schedules.")
    }
    role = access.kind
  } else {
    role = assertBookingReadAccess(assured, existing.companyId)
  }
  if (role === "staff" && assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations staff permission is required to update pickups.")
  }
  if (role === "customer" && input.status && input.status !== existing.status) {
    throw new AuthorizationError("Only operations staff can change pickup execution status.")
  }

  return repo.updatePickupAtomic({
    pickupId,
    scheduledDate: input.scheduledDate
      ? parseDateInput(input.scheduledDate, "scheduledDate")
      : undefined,
    windowLabel: input.windowLabel?.trim(),
    timezone: input.timezone?.trim(),
    address: input.address,
    contactName: input.contactName?.trim(),
    contactPhone: input.contactPhone,
    instructions: input.instructions,
    status: input.status,
    actorId: assured.userId,
    isStaff: role === "staff",
    requestId: input.requestId,
  })
}

export async function getDeliveryForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  shipmentId: string,
): Promise<DeliveryView | null> {
  const assured = assertSessionAssured(actor)
  const shipment = await repo.findShipmentById(shipmentId)
  if (!shipment) {
    throw new NotFoundError("Shipment not found.")
  }
  const access = resolveShipmentAccess(assured, shipment)
  if (access.kind === "customer" && !access.partyRoles.includes("recipient")) {
    throw new AuthorizationError("Recipient access is required to view delivery evidence.")
  }
  return repo.findDeliveryByShipmentId(shipmentId)
}

export async function recordDeliveryForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  shipmentId: string,
  input: {
    readonly receivedByName: string
    readonly deliveredAt: string
    readonly timezone: string
    readonly condition: DeliveryCondition
    readonly expectedPackages?: number
    readonly observedPackages: number
    readonly evidenceNotes?: string | null
    readonly evidenceReference?: string | null
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<RecordDeliveryResult> {
  const assured = assertSessionAssured(actor)
  const shipment = await repo.findShipmentById(shipmentId)
  if (!shipment) {
    throw new NotFoundError("Shipment not found.")
  }
  const ops = assertBookingOperationsWriteAccess(assured, shipment.companyId)

  const cleanKey = input.idempotencyKey?.trim()
  if (!cleanKey) {
    throw new ValidationError("Idempotency-Key header is required when recording delivery.", {
      "Idempotency-Key": ["Provide an Idempotency-Key header."],
    })
  }

  const deliveredAt = parseDateInput(input.deliveredAt, "deliveredAt")
  const requestHash = hashPayload({
    shipmentId,
    receivedByName: input.receivedByName.trim(),
    deliveredAt: deliveredAt.toISOString(),
    timezone: input.timezone.trim(),
    condition: input.condition,
    expectedPackages: input.expectedPackages ?? null,
    observedPackages: input.observedPackages,
    evidenceNotes: input.evidenceNotes ?? null,
    evidenceReference: input.evidenceReference ?? null,
  })

  return repo.recordDeliveryAtomic({
    shipmentId,
    receivedByName: input.receivedByName.trim(),
    deliveredAt,
    timezone: input.timezone.trim(),
    condition: input.condition,
    expectedPackages: input.expectedPackages,
    observedPackages: input.observedPackages,
    evidenceNotes: input.evidenceNotes?.trim() || null,
    evidenceReference: input.evidenceReference?.trim() || null,
    actorId: ops.userId,
    idempotencyKey: cleanKey,
    requestHash,
    requestId: input.requestId,
  })
}

export async function listBookingChangeRequestsForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly status?: BookingChangeStatus
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{
  readonly items: readonly BookingChangeRequestView[]
  readonly nextCursor: string | null
}> {
  const scope = resolveActorScopedCompanies(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  return repo.listBookingChangeRequestsForCompanies({
    companyIds: scope.companyIds,
    status: options.status,
    limit,
    cursor,
  })
}

export async function getBookingChangeRequestForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  changeRequestId: string,
): Promise<BookingChangeRequestView> {
  const assured = assertSessionAssured(actor)
  const record = await repo.findBookingChangeRequestById(changeRequestId)
  if (!record) {
    throw new NotFoundError("Booking change request not found.")
  }
  assertBookingReadAccess(assured, record.companyId)
  return record
}

export async function createBookingChangeRequestForCustomer(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  bookingId: string,
  input: {
    readonly type: BookingChangeType
    readonly requestedPickupDate?: string | null
    readonly requestedDestination?: string | null
    readonly reason: string
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<{
  readonly changeRequest: BookingChangeRequestView
  readonly idempotentReplay: boolean
}> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findBookingById(bookingId)
  if (!existing) {
    throw new NotFoundError("Booking not found.")
  }
  const customer = assertBookingCustomerWriteAccess(assured, existing.companyId)
  const requestedPickupDate =
    parseOptionalDate(input.requestedPickupDate, "requestedPickupDate") ?? null

  const cleanKey = input.idempotencyKey?.trim() || null
  const requestHash = cleanKey
    ? hashPayload({
        bookingId,
        type: input.type,
        requestedPickupDate: requestedPickupDate?.toISOString() ?? null,
        requestedDestination: input.requestedDestination?.trim() ?? null,
        reason: input.reason.trim(),
      })
    : null

  return repo.createBookingChangeRequestAtomic({
    bookingId,
    type: input.type,
    requestedPickupDate,
    requestedDestination: input.requestedDestination?.trim() || null,
    reason: input.reason.trim(),
    actorId: customer.userId,
    idempotencyKey: cleanKey,
    requestHash,
    requestId: input.requestId,
  })
}

export async function decideBookingChangeRequestForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  changeRequestId: string,
  input: {
    readonly decision: "approved" | "declined"
    readonly decisionReason: string
    readonly carrierOutcome?: string | null
    readonly idempotencyKey?: string | null
    readonly requestId: string
  },
): Promise<{
  readonly changeRequest: BookingChangeRequestView
  readonly idempotentReplay: boolean
}> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findBookingChangeRequestById(changeRequestId)
  if (!existing) {
    throw new NotFoundError("Booking change request not found.")
  }
  const ops = assertBookingOperationsWriteAccess(assured, existing.companyId)

  const cleanKey = input.idempotencyKey?.trim() || null
  const requestHash = cleanKey
    ? hashPayload({
        changeRequestId,
        decision: input.decision,
        decisionReason: input.decisionReason.trim(),
        carrierOutcome: input.carrierOutcome?.trim() || null,
      })
    : null

  return repo.decideBookingChangeRequestAtomic({
    changeRequestId,
    decision: input.decision,
    decisionReason: input.decisionReason.trim(),
    carrierOutcome: input.carrierOutcome?.trim() || null,
    actorId: ops.userId,
    idempotencyKey: cleanKey,
    requestHash,
    requestId: input.requestId,
  })
}

export async function listAddressesForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
): Promise<readonly AddressView[]> {
  const scope = resolveActorScopedCompanies(actor)
  return repo.listAddressesForCompanies(scope.companyIds)
}

export async function listAddressesPageForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly AddressView[]; readonly nextCursor: string | null }> {
  const scope = resolveActorScopedCompanies(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  return repo.listAddressesForCompaniesPage({
    companyIds: scope.companyIds,
    limit,
    cursor,
  })
}

export async function createAddressForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly label: string
    readonly companyName: string
    readonly contactName: string
    readonly streetLine1: string
    readonly city: string
    readonly postalCode?: string | null
    readonly country: string
    readonly phone?: string | null
    readonly companyId?: string
    readonly requestId: string
  },
): Promise<AddressView> {
  const scope = resolveActorScopedCompanies(actor)
  let targetCompanyId = scope.activeCompanyId ?? scope.companyIds[0]
  if (input.companyId) {
    if (!scope.companyIds.includes(input.companyId)) {
      throw new AuthorizationError("Cannot create an address for an unassigned company.")
    }
    targetCompanyId = input.companyId
  }
  if (!targetCompanyId) {
    throw new AuthorizationError("No active company available for address creation.")
  }
  if (scope.isStaff && scope.assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations staff permission is required.")
  }

  return repo.createAddressAtomic({
    companyId: targetCompanyId,
    label: input.label.trim(),
    companyName: input.companyName.trim(),
    contactName: input.contactName.trim(),
    streetLine1: input.streetLine1.trim(),
    city: input.city.trim(),
    postalCode: input.postalCode?.trim() || null,
    country: input.country.trim(),
    phone: input.phone?.trim() || null,
    actorId: scope.assured.userId,
    requestId: input.requestId,
  })
}

export async function updateAddressForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  addressId: string,
  input: {
    readonly label?: string
    readonly companyName?: string
    readonly contactName?: string
    readonly streetLine1?: string
    readonly city?: string
    readonly postalCode?: string | null
    readonly country?: string
    readonly phone?: string | null
    readonly requestId: string
  },
): Promise<AddressView> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findAddressById(addressId)
  if (!existing) {
    throw new NotFoundError("Saved address not found.")
  }
  const role = assertBookingReadAccess(assured, existing.companyId)
  if (role === "staff" && assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations permission is required.")
  }

  return repo.updateAddressAtomic({
    addressId,
    label: input.label?.trim(),
    companyName: input.companyName?.trim(),
    contactName: input.contactName?.trim(),
    streetLine1: input.streetLine1?.trim(),
    city: input.city?.trim(),
    postalCode: input.postalCode,
    country: input.country?.trim(),
    phone: input.phone,
    actorId: assured.userId,
    requestId: input.requestId,
  })
}

export async function deleteAddressForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  addressId: string,
  requestId: string,
): Promise<void> {
  const assured = assertSessionAssured(actor)
  const existing = await repo.findAddressById(addressId)
  if (!existing) {
    throw new NotFoundError("Saved address not found.")
  }
  const role = assertBookingReadAccess(assured, existing.companyId)
  if (role === "staff" && assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations permission is required.")
  }

  await repo.deleteAddressAtomic({
    addressId,
    actorId: assured.userId,
    requestId,
  })
}

export async function listNotificationsForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly unreadOnly?: boolean
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{
  readonly items: readonly NotificationView[]
  readonly unreadCount: number
  readonly nextCursor: string | null
}> {
  const assured = assertSessionAssured(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  return repo.listNotificationsForUser({
    userId: assured.userId,
    unreadOnly: options.unreadOnly,
    limit,
    cursor,
  })
}

export async function markNotificationsReadForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly notificationIds?: readonly string[]
    readonly before?: string
  },
): Promise<{ readonly updatedCount: number }> {
  const assured = assertSessionAssured(actor)
  return repo.markNotificationsReadAtomic({
    userId: assured.userId,
    notificationIds: input.notificationIds,
    before: input.before ? parseDateInput(input.before, "before") : undefined,
  })
}

export async function listCarriersForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  status?: CarrierStatus,
): Promise<readonly CarrierView[]> {
  assertOperationsActor(actor)
  return repo.listCarriers(status)
}

export async function listCarriersPageForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly status?: CarrierStatus
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly CarrierView[]; readonly nextCursor: string | null }> {
  assertCarrierManagerActor(actor)
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  return repo.listCarriersPage({
    status: options.status,
    limit,
    cursor,
  })
}

export async function createCarrierForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly name: string
    readonly service: string
    readonly contactEmail?: string | null
    readonly requestId: string
  },
): Promise<CarrierView> {
  const manager = assertCarrierManagerActor(actor)
  return repo.createCarrierAtomic({
    name: input.name.trim(),
    service: input.service,
    contactEmail: input.contactEmail?.trim() || null,
    actorId: manager.userId,
    requestId: input.requestId,
  })
}

export async function updateCarrierForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  carrierId: string,
  input: {
    readonly name?: string
    readonly service?: string
    readonly contactEmail?: string | null
    readonly status?: CarrierStatus
    readonly requestId: string
  },
): Promise<CarrierView> {
  const manager = assertCarrierManagerActor(actor)
  return repo.updateCarrierAtomic({
    carrierId,
    name: input.name?.trim(),
    service: input.service,
    contactEmail: input.contactEmail,
    status: input.status,
    actorId: manager.userId,
    requestId: input.requestId,
  })
}

export async function listExceptionsForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  options: {
    readonly status?: ExceptionStatus
    readonly limit?: number
    readonly cursor?: string | null
  } = {},
): Promise<{ readonly items: readonly ExceptionItemView[]; readonly nextCursor: string | null }> {
  const ops = assertOperationsActor(actor)
  await repo.detectOverdueCarrierConfirmationsAtomic({
    companyIds: ops.staffAssignedCompanyIds,
  })
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  return repo.listExceptionItems({
    companyIds: ops.staffAssignedCompanyIds,
    status: options.status,
    limit,
    cursor,
  })
}

export async function sweepOverdueCarrierConfirmations(
  repo: FulfilmentRepository,
  options: { readonly olderThanMinutes?: number; readonly now?: Date } = {},
): Promise<number> {
  return repo.detectOverdueCarrierConfirmationsAtomic(options)
}

export async function createExceptionForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly companyId: string
    readonly bookingId?: string
    readonly shipmentId?: string
    readonly exceptionType: ExceptionType
    readonly reason: string
    readonly dueAt?: string | null
    readonly nextAction?: string | null
    readonly lastCustomerUpdate?: string | null
    readonly requestId: string
  },
): Promise<{ readonly item: ExceptionItemView; readonly deduplicated: boolean }> {
  const ops = assertBookingOperationsWriteAccess(assertSessionAssured(actor), input.companyId)
  return repo.createExceptionItemAtomic({
    companyId: input.companyId,
    bookingId: input.bookingId,
    shipmentId: input.shipmentId,
    exceptionType: input.exceptionType,
    reason: input.reason.trim(),
    dueAt: parseOptionalDate(input.dueAt, "dueAt") ?? null,
    nextAction: input.nextAction?.trim() || null,
    lastCustomerUpdate: input.lastCustomerUpdate?.trim() || null,
    actorId: ops.userId,
    requestId: input.requestId,
  })
}

export async function updateExceptionForStaff(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
  exceptionId: string,
  input: {
    readonly status?: ExceptionStatus
    readonly ownerStaffId?: string | null
    readonly dueAt?: string | null
    readonly nextAction?: string | null
    readonly lastCustomerUpdate?: string | null
    readonly requestId: string
  },
): Promise<ExceptionItemView> {
  const ops = assertOperationsActor(actor)
  return repo.updateExceptionItemAtomic({
    exceptionId,
    allowedCompanyIds: ops.staffAssignedCompanyIds,
    status: input.status,
    ownerStaffId: input.ownerStaffId,
    dueAt: parseOptionalDate(input.dueAt, "dueAt"),
    nextAction: input.nextAction,
    lastCustomerUpdate: input.lastCustomerUpdate,
    actorId: ops.userId,
    requestId: input.requestId,
  })
}

export async function getFulfilmentOverviewForActor(
  repo: FulfilmentRepository,
  actor: ActorSessionContext | null,
): Promise<{
  readonly totalShipments: number
  readonly activeShipments: number
  readonly deliveredShipments: number
  readonly openPickups: number
  readonly pendingBookingChanges: number
  readonly openExceptions: number
  readonly unreadNotifications: number
  readonly recentShipments: readonly ShipmentView[]
}> {
  const assured = assertSessionAssured(actor)
  const loadUnreadCount = async () =>
    (await repo.listNotificationsForUser({ userId: assured.userId, limit: 1 })).unreadCount

  if (isStaffRole(assured.staffRole)) {
    if (assured.staffRole === "config_admin") {
      return {
        totalShipments: 0,
        activeShipments: 0,
        deliveredShipments: 0,
        openPickups: 0,
        pendingBookingChanges: 0,
        openExceptions: 0,
        unreadNotifications: await loadUnreadCount(),
        recentShipments: [],
      }
    }
    if (assured.staffRole === "operations") {
      await repo.detectOverdueCarrierConfirmationsAtomic({
        companyIds: assured.staffAssignedCompanyIds,
      })
    }
    const summary = await repo.getFulfilmentOverviewForCompanies({
      companyIds: assured.staffAssignedCompanyIds,
      userId: assured.userId,
      isStaff: true,
    })
    return {
      ...summary,
      recentShipments: summary.recentShipments.map((s) => projectShipmentForActor(s, assured)),
    }
  }

  const activeMemberships = assured.memberships.filter((m) => m.status === "active")
  const firstMembership = activeMemberships[0]
  if (!firstMembership) {
    return {
      totalShipments: 0,
      activeShipments: 0,
      deliveredShipments: 0,
      openPickups: 0,
      pendingBookingChanges: 0,
      openExceptions: 0,
      unreadNotifications: await loadUnreadCount(),
      recentShipments: [],
    }
  }

  const activeCompanyId =
    assured.activeCompanyId &&
    activeMemberships.some((m) => m.companyId === assured.activeCompanyId)
      ? assured.activeCompanyId
      : firstMembership.companyId

  const summary = await repo.getFulfilmentOverviewForCompanies({
    companyIds: [activeCompanyId],
    userId: assured.userId,
    isStaff: false,
  })
  return {
    ...summary,
    recentShipments: summary.recentShipments.map((s) => projectShipmentForActor(s, assured)),
  }
}
