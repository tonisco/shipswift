import { randomBytes } from "node:crypto"

import { isShipmentDispatchReady } from "../../../../contracts/fulfilment"
import {
  type ActorSessionContext,
  assertSessionAssured,
  findActiveMembership,
  isStaffAssignedToCompany,
} from "../../identity/domain/access"
import { AuthorizationError, ConflictError, ValidationError } from "../../identity/domain/errors"

export { isShipmentDispatchReady }

export type BookingStatus = "awaiting_carrier_confirmation" | "confirmed" | "rejected" | "cancelled"
export type CarrierStatus = "active" | "paused"
export type ShipmentStatus =
  | "booked"
  | "awaiting_pickup"
  | "in_transit"
  | "customs_review"
  | "delivered"
  | "cancelled"
  | "rejected_at_intake"

export type ShipmentPartyRole = "sender" | "recipient" | "payer"
export type PickupStatus = "requested" | "scheduled" | "collected" | "missed" | "cancelled"
export type DeliveryCondition =
  "received_in_good_condition" | "packaging_issue_noted" | "damage_reported" | "shortage_reported"
export type DeliveryOutcome = "delivered" | "delivery_exception"
export type CargoInvoiceStatus = "draft" | "submitted" | "accepted_at_intake" | "rejected_at_intake"
export type IntakeCondition = "intact" | "damaged" | "shortage" | "discrepancy"
export type IntakeOutcome = "accepted_at_intake" | "rejected_at_intake"
export type BookingChangeType = "amendment" | "cancellation"
export type BookingChangeStatus = "pending_review" | "approved" | "declined"
export type ExceptionType =
  | "overdue_carrier_confirmation"
  | "missed_pickup"
  | "intake_rejection"
  | "delivery_exception"
  | "booking_change_pending"
  | "document_quarantined"
  | "unmatched_settlement"
export type ExceptionStatus = "open" | "in_progress" | "resolved"

export const FULFILMENT_EVENT_TYPES = {
  NOTIFY_BOOKING_CONFIRMED: "fulfilment.notify_booking_confirmed",
  NOTIFY_BOOKING_REJECTED: "fulfilment.notify_booking_rejected",
  NOTIFY_INTAKE_REJECTED: "fulfilment.notify_intake_rejected",
  NOTIFY_SHIPMENT_MILESTONE: "fulfilment.notify_shipment_milestone",
  NOTIFY_DELIVERY_RECORDED: "fulfilment.notify_delivery_recorded",
  NOTIFY_BOOKING_CHANGE_DECIDED: "fulfilment.notify_booking_change_decided",
} as const

export interface AddressSnapshot {
  readonly label?: string
  readonly companyName: string
  readonly contactName: string
  readonly streetLine1: string
  readonly city: string
  readonly postalCode?: string | null
  readonly country: string
  readonly phone?: string | null
}

export interface CarrierView {
  readonly id: string
  readonly name: string
  readonly service: string
  readonly contactEmail: string | null
  readonly status: CarrierStatus
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface BookingInternal {
  readonly id: string
  readonly reference: string
  readonly quoteRequestId: string
  readonly quoteReference: string
  readonly quoteAcceptanceId: string
  readonly companyId: string
  readonly companyName: string | null
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly carrierReference: string | null
  readonly status: BookingStatus
  readonly service: string
  readonly origin: string
  readonly destination: string
  readonly currency: string
  readonly agreedSellingMinor: number
  readonly estimatedCostMinor: number
  readonly contactName: string | null
  readonly contactEmail: string | null
  readonly contactPhone: string | null
  readonly collectionAddressSnapshot: AddressSnapshot | null
  readonly deliveryAddressSnapshot: AddressSnapshot | null
  readonly preferredCollectionDate: Date | null
  readonly handlingInstructions: string | null
  readonly confirmedAt: Date | null
  readonly rejectedAt: Date | null
  readonly rejectionReason: string | null
  readonly cancelledAt: Date | null
  readonly replacesBookingId: string | null
  readonly replacementBookingId: string | null
  readonly replacementBookingReference: string | null
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly cargoInvoices: readonly CargoInvoiceView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface BookingView {
  readonly id: string
  readonly reference: string
  readonly quoteRequestId: string
  readonly quoteReference: string
  readonly companyId: string
  readonly companyName: string | null
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly carrierReference: string | null
  readonly status: BookingStatus
  readonly service: string
  readonly origin: string
  readonly destination: string
  readonly currency: string
  readonly agreedSellingMinor: number
  readonly estimatedCostMinor?: number
  readonly contactName: string | null
  readonly contactEmail: string | null
  readonly contactPhone: string | null
  readonly collectionAddressSnapshot: AddressSnapshot | null
  readonly deliveryAddressSnapshot: AddressSnapshot | null
  readonly preferredCollectionDate: Date | null
  readonly handlingInstructions: string | null
  readonly confirmedAt: Date | null
  readonly rejectedAt: Date | null
  readonly rejectionReason: string | null
  readonly cancelledAt: Date | null
  readonly replacesBookingId: string | null
  readonly replacementBookingId: string | null
  readonly replacementBookingReference: string | null
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly cargoInvoices: readonly CargoInvoiceView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface ShipmentPartyView {
  readonly id: string
  readonly companyId: string
  readonly companyName: string | null
  readonly role: ShipmentPartyRole
  readonly active: boolean
}

export interface ShipmentEventInternal {
  readonly id: string
  readonly shipmentId: string
  readonly status: ShipmentStatus
  readonly title: string
  readonly location: string | null
  readonly notes: string | null
  readonly internalNote: string | null
  readonly occurredAt: Date
  readonly recordedAt: Date
}

export interface ShipmentEventView {
  readonly id: string
  readonly shipmentId: string
  readonly status: ShipmentStatus
  readonly title: string
  readonly location: string | null
  readonly notes: string | null
  readonly internalNote?: string | null
  readonly occurredAt: Date
  readonly recordedAt: Date
}

export interface PickupView {
  readonly id: string
  readonly reference: string
  readonly shipmentId: string
  readonly shipmentReference: string
  readonly companyId: string
  readonly scheduledDate: Date
  readonly windowLabel: string
  readonly timezone: string
  readonly addressSnapshot: AddressSnapshot
  readonly contactName: string
  readonly contactPhone: string | null
  readonly instructions: string | null
  readonly status: PickupStatus
  readonly latestCargoInvoiceStatus?: CargoInvoiceStatus | null
  readonly latestCargoInvoiceReference?: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface DeliveryView {
  readonly id: string
  readonly shipmentId: string
  readonly companyId: string
  readonly receivedByName: string
  readonly deliveredAt: Date
  readonly timezone: string
  readonly condition: DeliveryCondition
  readonly expectedPackages: number
  readonly observedPackages: number
  readonly outcome: DeliveryOutcome
  readonly evidenceNotes: string | null
  readonly evidenceReference: string | null
  readonly createdAt: Date
}

export interface IntakeInspectionView {
  readonly id: string
  readonly cargoInvoiceId: string
  readonly shipmentId: string
  readonly expectedCartons: number
  readonly observedCartons: number
  readonly condition: IntakeCondition
  readonly outcome: IntakeOutcome
  readonly reason: string | null
  readonly evidenceNotes: string | null
  readonly heldCartonsAction: string | null
  readonly inspectedAt: Date
}

export interface CargoInvoiceView {
  readonly id: string
  readonly reference: string
  readonly shipmentId: string | null
  readonly bookingId: string
  readonly bookingReference: string
  readonly companyId: string
  readonly declaredCartonCount: number
  readonly goodsSummary: string
  readonly declaredValueMinor: number
  readonly currency: string
  readonly status: CargoInvoiceStatus
  readonly replacesInvoiceId: string | null
  readonly replacementBookingId: string | null
  readonly replacementBookingReference: string | null
  readonly replacementInvoiceId: string | null
  readonly submittedAt: Date | null
  readonly intakeInspection: IntakeInspectionView | null
  readonly createdAt: Date
}

export interface ShipmentInternal {
  readonly id: string
  readonly reference: string
  readonly bookingId: string
  readonly bookingReference: string
  readonly companyId: string
  readonly companyName: string | null
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly carrierReference: string | null
  readonly assignedStaffId: string | null
  readonly assignedStaffName: string | null
  readonly status: ShipmentStatus
  readonly service: string
  readonly origin: string
  readonly destination: string
  readonly currency: string
  readonly agreedSellingMinor: number
  readonly estimatedCostMinor: number
  readonly estimatedArrivalAt: Date | null
  readonly nextMilestone: string | null
  readonly collectionAddressSnapshot: AddressSnapshot | null
  readonly deliveryAddressSnapshot: AddressSnapshot | null
  readonly lastMilestoneAt: Date | null
  readonly deliveredAt: Date | null
  readonly cancelledAt: Date | null
  readonly parties: readonly ShipmentPartyView[]
  readonly events: readonly ShipmentEventInternal[]
  readonly pickups: readonly PickupView[]
  readonly delivery: DeliveryView | null
  readonly cargoInvoices: readonly CargoInvoiceView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface ShipmentView {
  readonly id: string
  readonly reference: string
  readonly bookingId: string
  readonly bookingReference: string
  readonly companyId: string
  readonly companyName: string | null
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly carrierReference: string | null
  readonly assignedStaffId: string | null
  readonly assignedStaffName: string | null
  readonly status: ShipmentStatus
  readonly service: string
  readonly origin: string
  readonly destination: string
  readonly currency?: string
  readonly agreedSellingMinor?: number
  readonly estimatedCostMinor?: number
  readonly estimatedArrivalAt: Date | null
  readonly nextMilestone: string | null
  readonly collectionAddressSnapshot: AddressSnapshot | null
  readonly deliveryAddressSnapshot: AddressSnapshot | null
  readonly lastMilestoneAt: Date | null
  readonly deliveredAt: Date | null
  readonly cancelledAt: Date | null
  readonly viewerPartyRoles: readonly ShipmentPartyRole[]
  readonly parties: readonly ShipmentPartyView[]
  readonly events: readonly ShipmentEventView[]
  readonly pickups: readonly PickupView[]
  readonly delivery: DeliveryView | null
  readonly cargoInvoices: readonly CargoInvoiceView[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface PublicTrackingView {
  readonly reference: string
  readonly status: ShipmentStatus
  readonly service: string
  readonly origin: string
  readonly destination: string
  readonly estimatedArrivalAt: Date | null
  readonly lastMilestoneAt: Date | null
  readonly milestones: readonly {
    readonly status: ShipmentStatus
    readonly title: string
    readonly location: string | null
    readonly occurredAt: Date
  }[]
}

export interface BookingChangeRequestView {
  readonly id: string
  readonly reference: string
  readonly bookingId: string
  readonly bookingReference: string
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly companyId: string
  readonly companyName: string | null
  readonly type: BookingChangeType
  readonly status: BookingChangeStatus
  readonly requestedPickupDate: Date | null
  readonly requestedDestination: string | null
  readonly reason: string
  readonly decisionReason: string | null
  readonly carrierOutcome: string | null
  readonly decidedAt: Date | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface AddressView {
  readonly id: string
  readonly companyId: string
  readonly label: string
  readonly companyName: string
  readonly contactName: string
  readonly streetLine1: string
  readonly city: string
  readonly postalCode: string | null
  readonly country: string
  readonly phone: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface NotificationView {
  readonly id: string
  readonly userId: string
  readonly companyId: string | null
  readonly title: string
  readonly body: string
  readonly resourceType: string
  readonly resourceId: string | null
  readonly reference: string | null
  readonly readAt: Date | null
  readonly createdAt: Date
}

export interface ExceptionItemView {
  readonly id: string
  readonly companyId: string
  readonly companyName: string | null
  readonly bookingId: string | null
  readonly bookingReference: string | null
  readonly shipmentId: string | null
  readonly shipmentReference: string | null
  readonly exceptionType: ExceptionType
  readonly reason: string
  readonly status: ExceptionStatus
  readonly ownerStaffId: string | null
  readonly ownerStaffName: string | null
  readonly dueAt: Date | null
  readonly nextAction: string | null
  readonly lastCustomerUpdate: string | null
  readonly resolvedAt: Date | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export function generateFulfilmentReference(prefix: "BK" | "SS" | "PU" | "BR" | "CI"): string {
  const bytes = prefix === "SS" ? 5 : 4
  return `${prefix}-${randomBytes(bytes).toString("hex").toUpperCase()}`
}

export function assertOperationsActor(actor: ActorSessionContext | null): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "operations") {
    throw new AuthorizationError("Operations staff permission is required.")
  }
  return assured
}

export function assertCarrierManagerActor(actor: ActorSessionContext | null): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "operations" && assured.staffRole !== "config_admin") {
    throw new AuthorizationError("Operations or config admin permission is required.")
  }
  return assured
}

export function assertBookingReadAccess(
  actor: ActorSessionContext,
  bookingCompanyId: string,
): "customer" | "staff" {
  assertSessionAssured(actor)
  if (isStaffAssignedToCompany(actor, bookingCompanyId)) {
    return "staff"
  }
  if (findActiveMembership(actor, bookingCompanyId)) {
    return "customer"
  }
  throw new AuthorizationError("You do not have access to this booking.")
}

export function assertBookingCustomerWriteAccess(
  actor: ActorSessionContext,
  bookingCompanyId: string,
): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (!findActiveMembership(assured, bookingCompanyId)) {
    throw new AuthorizationError("Active company membership is required to update this booking.")
  }
  return assured
}

export function assertBookingOperationsWriteAccess(
  actor: ActorSessionContext,
  bookingCompanyId: string,
): ActorSessionContext {
  const ops = assertOperationsActor(actor)
  if (!ops.staffAssignedCompanyIds.includes(bookingCompanyId)) {
    throw new AuthorizationError("You are not assigned to this customer company.")
  }
  return ops
}

export function resolveShipmentAccess(
  actor: ActorSessionContext,
  shipment: Pick<ShipmentInternal, "companyId" | "parties">,
): {
  readonly kind: "staff" | "customer"
  readonly partyRoles: readonly ShipmentPartyRole[]
} {
  assertSessionAssured(actor)

  const activeCompanyIdsForActor = new Set(
    actor.memberships.filter((m) => m.status === "active").map((m) => m.companyId),
  )

  const staffCompanies = new Set(actor.staffAssignedCompanyIds)
  if (
    (actor.staffRole === "operations" || actor.staffRole === "finance") &&
    (staffCompanies.has(shipment.companyId) ||
      shipment.parties.some((p) => p.active && staffCompanies.has(p.companyId)))
  ) {
    return { kind: "staff", partyRoles: ["sender", "recipient", "payer"] }
  }

  const activeParties = shipment.parties.filter((p) => p.active)
  if (activeParties.length > 0) {
    const roles = new Set<ShipmentPartyRole>()
    for (const party of activeParties) {
      if (activeCompanyIdsForActor.has(party.companyId)) {
        roles.add(party.role)
      }
    }
    if (roles.size === 0) {
      throw new AuthorizationError("You do not have access to this shipment.")
    }
    return { kind: "customer", partyRoles: [...roles] }
  }

  if (activeCompanyIdsForActor.has(shipment.companyId)) {
    return { kind: "customer", partyRoles: ["sender", "recipient", "payer"] }
  }

  throw new AuthorizationError("You do not have access to this shipment.")
}

export function projectBookingForActor(
  booking: BookingInternal,
  actor: ActorSessionContext,
): BookingView {
  const isStaff = isStaffAssignedToCompany(actor, booking.companyId)
  return {
    id: booking.id,
    reference: booking.reference,
    quoteRequestId: booking.quoteRequestId,
    quoteReference: booking.quoteReference,
    companyId: booking.companyId,
    companyName: booking.companyName,
    carrierId: booking.carrierId,
    carrierName: booking.carrierName,
    carrierReference: booking.carrierReference,
    status: booking.status,
    service: booking.service,
    origin: booking.origin,
    destination: booking.destination,
    currency: booking.currency,
    agreedSellingMinor: booking.agreedSellingMinor,
    ...(isStaff ? { estimatedCostMinor: booking.estimatedCostMinor } : {}),
    contactName: booking.contactName,
    contactEmail: booking.contactEmail,
    contactPhone: booking.contactPhone,
    collectionAddressSnapshot: booking.collectionAddressSnapshot,
    deliveryAddressSnapshot: booking.deliveryAddressSnapshot,
    preferredCollectionDate: booking.preferredCollectionDate,
    handlingInstructions: booking.handlingInstructions,
    confirmedAt: booking.confirmedAt,
    rejectedAt: booking.rejectedAt,
    rejectionReason: booking.rejectionReason,
    cancelledAt: booking.cancelledAt,
    replacesBookingId: booking.replacesBookingId,
    replacementBookingId: booking.replacementBookingId,
    replacementBookingReference: booking.replacementBookingReference,
    shipmentId: booking.shipmentId,
    shipmentReference: booking.shipmentReference,
    cargoInvoices: booking.cargoInvoices,
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
  }
}

export function projectShipmentForActor(
  shipment: ShipmentInternal,
  actor: ActorSessionContext,
): ShipmentView {
  const access = resolveShipmentAccess(actor, shipment)
  const isStaff = access.kind === "staff"
  const roleSet = new Set(access.partyRoles)
  const canSeePickup = isStaff || roleSet.has("sender")
  const canSeeDelivery = isStaff || roleSet.has("recipient")
  const canSeeCommercial = isStaff || roleSet.has("payer")

  return {
    id: shipment.id,
    reference: shipment.reference,
    bookingId: shipment.bookingId,
    bookingReference: shipment.bookingReference,
    companyId: shipment.companyId,
    companyName: shipment.companyName,
    carrierId: shipment.carrierId,
    carrierName: shipment.carrierName,
    carrierReference: shipment.carrierReference,
    assignedStaffId: shipment.assignedStaffId,
    assignedStaffName: shipment.assignedStaffName,
    status: shipment.status,
    service: shipment.service,
    origin: shipment.origin,
    destination: shipment.destination,
    ...(canSeeCommercial
      ? {
          currency: shipment.currency,
          agreedSellingMinor: shipment.agreedSellingMinor,
        }
      : {}),
    ...(isStaff ? { estimatedCostMinor: shipment.estimatedCostMinor } : {}),
    estimatedArrivalAt: shipment.estimatedArrivalAt,
    nextMilestone: shipment.nextMilestone,
    collectionAddressSnapshot: canSeePickup ? shipment.collectionAddressSnapshot : null,
    deliveryAddressSnapshot: canSeeDelivery ? shipment.deliveryAddressSnapshot : null,
    lastMilestoneAt: shipment.lastMilestoneAt,
    deliveredAt: shipment.deliveredAt,
    cancelledAt: shipment.cancelledAt,
    viewerPartyRoles: access.partyRoles,
    parties: isStaff
      ? shipment.parties
      : shipment.parties.filter((p) => p.active && roleSet.has(p.role)),
    events: shipment.events.map((event) => ({
      id: event.id,
      shipmentId: event.shipmentId,
      status: event.status,
      title: event.title,
      location: event.location,
      notes: event.notes,
      ...(isStaff ? { internalNote: event.internalNote } : {}),
      occurredAt: event.occurredAt,
      recordedAt: event.recordedAt,
    })),
    pickups: canSeePickup ? shipment.pickups : [],
    delivery: canSeeDelivery ? shipment.delivery : null,
    cargoInvoices: canSeePickup ? shipment.cargoInvoices : [],
    createdAt: shipment.createdAt,
    updatedAt: shipment.updatedAt,
  }
}

export function projectPublicTracking(shipment: ShipmentInternal): PublicTrackingView {
  return {
    reference: shipment.reference,
    status: shipment.status,
    service: shipment.service,
    origin: shipment.origin,
    destination: shipment.destination,
    estimatedArrivalAt: shipment.estimatedArrivalAt,
    lastMilestoneAt: shipment.lastMilestoneAt,
    milestones: shipment.events.map((event) => ({
      status: event.status,
      title: event.title,
      location: event.location,
      occurredAt: event.occurredAt,
    })),
  }
}

export function assertBookingRejectable(status: BookingStatus): void {
  if (status !== "awaiting_carrier_confirmation") {
    throw new ConflictError(
      `Booking cannot be rejected when status is ${status.replaceAll("_", " ")}.`,
      "booking_not_awaiting_confirmation",
    )
  }
}

export function assertBookingChangeAllowed(
  status: BookingStatus,
  shipmentStatus?: ShipmentStatus,
): void {
  if (status === "rejected" || status === "cancelled") {
    throw new ConflictError(`Cannot request a change for a ${status} booking.`, "booking_closed")
  }
  if (
    shipmentStatus === "delivered" ||
    shipmentStatus === "cancelled" ||
    shipmentStatus === "rejected_at_intake"
  ) {
    throw new ConflictError(
      `Cannot request a change once shipment status is ${shipmentStatus.replaceAll("_", " ")}.`,
      "shipment_closed",
    )
  }
}

const SHIPMENT_PROGRESS_RANK: Record<ShipmentStatus, number> = {
  booked: 1,
  awaiting_pickup: 2,
  in_transit: 3,
  customs_review: 4,
  delivered: 5,
  cancelled: 99,
  rejected_at_intake: 99,
}

export function resolveShipmentEventTransition(input: {
  readonly currentStatus: ShipmentStatus
  readonly nextStatus: ShipmentStatus
  readonly occurredAt: Date
  readonly lastMilestoneAt: Date | null
  readonly requiresAcceptedIntakeBeforeDispatch?: boolean
  readonly hasAcceptedIntake?: boolean
}): { readonly effectiveStatus: ShipmentStatus; readonly effectiveLastMilestoneAt: Date } {
  if (input.currentStatus === "cancelled" || input.currentStatus === "rejected_at_intake") {
    throw new ConflictError(
      `Shipment is closed (${input.currentStatus.replaceAll("_", " ")}) and cannot accept new milestones.`,
      "shipment_closed",
    )
  }

  if (input.nextStatus === "delivered") {
    throw new ValidationError(
      "Record final delivery handoff through the delivery endpoint to mark a shipment delivered.",
      { status: ["Use the delivery handoff endpoint to record delivered status."] },
    )
  }

  if (input.nextStatus === "cancelled" || input.nextStatus === "rejected_at_intake") {
    throw new ValidationError(
      "Use cancellation review or origin intake inspection to apply terminal states.",
      { status: ["Use the dedicated workflow for cancellation or intake rejection."] },
    )
  }

  if (input.currentStatus === "delivered") {
    throw new ConflictError(
      "Delivered shipments cannot transition back to an active transit state.",
      "shipment_already_delivered",
    )
  }

  if (
    !isShipmentDispatchReady({
      isReplacementShipment: Boolean(input.requiresAcceptedIntakeBeforeDispatch),
      hasAcceptedReplacementIntake: Boolean(input.hasAcceptedIntake),
    }) &&
    (input.nextStatus === "in_transit" || input.nextStatus === "customs_review")
  ) {
    throw new ConflictError(
      "Replacement shipment requires an accepted origin intake inspection before dispatch.",
      "intake_inspection_required",
    )
  }

  const isDelayedHistoricalEvent =
    input.lastMilestoneAt !== null && input.occurredAt.getTime() < input.lastMilestoneAt.getTime()

  if (isDelayedHistoricalEvent) {
    const advancesStatus =
      SHIPMENT_PROGRESS_RANK[input.nextStatus] > SHIPMENT_PROGRESS_RANK[input.currentStatus]
    return {
      effectiveStatus: advancesStatus ? input.nextStatus : input.currentStatus,
      effectiveLastMilestoneAt: input.lastMilestoneAt,
    }
  }

  if (SHIPMENT_PROGRESS_RANK[input.nextStatus] < SHIPMENT_PROGRESS_RANK[input.currentStatus]) {
    throw new ConflictError(
      `Cannot regress shipment status from ${input.currentStatus} to ${input.nextStatus}.`,
      "invalid_shipment_transition",
    )
  }

  return {
    effectiveStatus: input.nextStatus,
    effectiveLastMilestoneAt: input.occurredAt,
  }
}

export function evaluateIntakeInspection(input: {
  readonly expectedCartons: number
  readonly observedCartons: number
  readonly condition: IntakeCondition
}): { readonly outcome: IntakeOutcome; readonly blocksDispatch: boolean } {
  if (input.observedCartons !== input.expectedCartons || input.condition !== "intact") {
    return { outcome: "rejected_at_intake", blocksDispatch: true }
  }
  return { outcome: "accepted_at_intake", blocksDispatch: false }
}

export const DEFAULT_CARRIER_CONFIRMATION_SLA_MINUTES = 240

export function assertOriginIntakeAllowed(shipmentStatus: ShipmentStatus): void {
  if (shipmentStatus !== "booked" && shipmentStatus !== "awaiting_pickup") {
    throw new ConflictError(
      `Origin intake inspection cannot be recorded once shipment is ${shipmentStatus.replaceAll("_", " ")}.`,
      "shipment_not_at_origin_intake",
    )
  }
}

export function assertReplacementDeliveryAllowed(input: {
  readonly isReplacementShipment: boolean
  readonly hasAcceptedIntake: boolean
}): void {
  if (
    !isShipmentDispatchReady({
      isReplacementShipment: input.isReplacementShipment,
      hasAcceptedReplacementIntake: input.hasAcceptedIntake,
    })
  ) {
    throw new ConflictError(
      "Replacement shipment requires an accepted origin intake inspection before delivery.",
      "intake_inspection_required",
    )
  }
}

export function resolveAuthoritativeExpectedPackages(input: {
  readonly acceptedIntakeCartons: number | null
  readonly quoteCargoPackageTotal: number | null
  readonly submittedExpectedPackages?: number
}): number {
  if (input.acceptedIntakeCartons !== null && input.acceptedIntakeCartons >= 1) {
    return input.acceptedIntakeCartons
  }
  if (input.quoteCargoPackageTotal !== null && input.quoteCargoPackageTotal >= 1) {
    return input.quoteCargoPackageTotal
  }
  if (input.submittedExpectedPackages !== undefined && input.submittedExpectedPackages >= 1) {
    return input.submittedExpectedPackages
  }
  throw new ValidationError(
    "Expected package count is required when no accepted origin intake exists.",
    {
      expectedPackages: ["Enter an expected package count of at least 1."],
    },
  )
}

export function evaluateDeliveryOutcome(input: {
  readonly expectedPackages: number
  readonly observedPackages: number
  readonly condition: DeliveryCondition
}): { readonly outcome: DeliveryOutcome; readonly marksDelivered: boolean } {
  if (
    input.condition === "received_in_good_condition" &&
    input.observedPackages === input.expectedPackages
  ) {
    return { outcome: "delivered", marksDelivered: true }
  }
  return { outcome: "delivery_exception", marksDelivered: false }
}
