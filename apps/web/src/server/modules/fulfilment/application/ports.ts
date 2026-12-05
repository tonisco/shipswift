import type {
  AddressSnapshot,
  AddressView,
  BookingChangeRequestView,
  BookingChangeStatus,
  BookingChangeType,
  BookingInternal,
  BookingStatus,
  CargoInvoiceView,
  CarrierStatus,
  CarrierView,
  DeliveryCondition,
  DeliveryView,
  ExceptionItemView,
  ExceptionStatus,
  ExceptionType,
  IntakeCondition,
  NotificationView,
  PickupStatus,
  PickupView,
  ShipmentInternal,
  ShipmentPartyRole,
  ShipmentStatus,
} from "../domain/fulfilment"

export interface FulfilmentListCursor {
  readonly createdAt: Date
  readonly id: string
}

export interface CarrierReservationRequest {
  readonly bookingId: string
  readonly bookingReference: string
  readonly carrierId: string
  readonly carrierName: string
  readonly carrierReference: string
  readonly origin: string
  readonly destination: string
  readonly service: string
}

export interface CarrierReservationResult {
  readonly accepted: boolean
  readonly carrierReference: string
  readonly mode: "manual_operations"
  readonly recordedAt: Date
}

export interface CarrierBookingGateway {
  readonly provider: string
  confirmManualReservation(input: CarrierReservationRequest): Promise<CarrierReservationResult>
}

export interface CarrierTrackingGateway {
  readonly provider: string
  getManualTrackingNote(carrierReference: string): string
}

export interface ConfirmBookingResult {
  readonly bookingId: string
  readonly bookingReference: string
  readonly shipmentId: string
  readonly shipmentReference: string
  readonly status: "confirmed"
  readonly idempotentReplay: boolean
}

export interface RecordDeliveryResult {
  readonly delivery: DeliveryView
  readonly shipmentStatus: ShipmentStatus
  readonly idempotentReplay: boolean
}

export interface FulfilmentRepository {
  findShipmentByPublicReference(reference: string): Promise<ShipmentInternal | null>

  listBookingsForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly status?: BookingStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly BookingInternal[]; readonly nextCursor: string | null }>

  findBookingById(bookingId: string): Promise<BookingInternal | null>

  updateBookingDetailsAtomic(input: {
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
  }): Promise<BookingInternal>

  confirmBookingAtomic(input: {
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
  }): Promise<ConfirmBookingResult>

  rejectBookingAtomic(input: {
    readonly bookingId: string
    readonly reason: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<BookingInternal>

  listShipmentsForActor(input: {
    readonly companyIds: readonly string[]
    readonly isStaff: boolean
    readonly status?: ShipmentStatus
    readonly search?: string
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly ShipmentInternal[]; readonly nextCursor: string | null }>

  findShipmentById(shipmentId: string): Promise<ShipmentInternal | null>

  recordShipmentEventAtomic(input: {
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
    readonly actorId: string
    readonly requestId: string
  }): Promise<ShipmentInternal>

  updateShipmentAssignmentAtomic(input: {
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
  }): Promise<ShipmentInternal>

  createCargoInvoiceAtomic(input: {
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
  }>

  updateCargoInvoiceAtomic(input: {
    readonly shipmentId: string
    readonly invoiceId: string
    readonly declaredCartonCount?: number
    readonly goodsSummary?: string
    readonly declaredValueMinor?: number
    readonly currency?: string
    readonly submit?: boolean
    readonly actorId: string
    readonly requestId: string
  }): Promise<CargoInvoiceView>

  recordIntakeInspectionAtomic(input: {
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
  }>

  listPickupsForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly isStaff?: boolean
    readonly status?: PickupStatus
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly PickupView[]; readonly nextCursor: string | null }>

  findPickupById(pickupId: string): Promise<PickupView | null>

  createPickupAtomic(input: {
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
  }): Promise<PickupView>

  updatePickupAtomic(input: {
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
  }): Promise<PickupView>

  findDeliveryByShipmentId(shipmentId: string): Promise<DeliveryView | null>

  recordDeliveryAtomic(input: {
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
  }): Promise<RecordDeliveryResult>

  listBookingChangeRequestsForCompanies(input: {
    readonly companyIds: readonly string[]
    readonly status?: BookingChangeStatus
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{
    readonly items: readonly BookingChangeRequestView[]
    readonly nextCursor: string | null
  }>

  findBookingChangeRequestById(requestId: string): Promise<BookingChangeRequestView | null>

  createBookingChangeRequestAtomic(input: {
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
  }>

  decideBookingChangeRequestAtomic(input: {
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
  }>

  listAddressesForCompanies(companyIds: readonly string[]): Promise<readonly AddressView[]>
  listAddressesForCompaniesPage(input: {
    readonly companyIds: readonly string[]
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly AddressView[]; readonly nextCursor: string | null }>
  findAddressById(addressId: string): Promise<AddressView | null>
  createAddressAtomic(input: {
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
  }): Promise<AddressView>
  updateAddressAtomic(input: {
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
  }): Promise<AddressView>
  deleteAddressAtomic(input: {
    readonly addressId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void>

  listNotificationsForUser(input: {
    readonly userId: string
    readonly unreadOnly?: boolean
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{
    readonly items: readonly NotificationView[]
    readonly unreadCount: number
    readonly nextCursor: string | null
  }>

  markNotificationsReadAtomic(input: {
    readonly userId: string
    readonly notificationIds?: readonly string[]
    readonly before?: Date
  }): Promise<{ readonly updatedCount: number }>

  listCarriers(status?: CarrierStatus): Promise<readonly CarrierView[]>
  listCarriersPage(input: {
    readonly status?: CarrierStatus
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly CarrierView[]; readonly nextCursor: string | null }>
  findCarrierById(carrierId: string): Promise<CarrierView | null>
  createCarrierAtomic(input: {
    readonly name: string
    readonly service: string
    readonly contactEmail: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<CarrierView>
  updateCarrierAtomic(input: {
    readonly carrierId: string
    readonly name?: string
    readonly service?: string
    readonly contactEmail?: string | null
    readonly status?: CarrierStatus
    readonly actorId: string
    readonly requestId: string
  }): Promise<CarrierView>

  listExceptionItems(input: {
    readonly companyIds: readonly string[]
    readonly status?: ExceptionStatus
    readonly limit: number
    readonly cursor?: FulfilmentListCursor | null
  }): Promise<{ readonly items: readonly ExceptionItemView[]; readonly nextCursor: string | null }>

  detectOverdueCarrierConfirmationsAtomic(input?: {
    readonly companyIds?: readonly string[]
    readonly olderThanMinutes?: number
    readonly now?: Date
  }): Promise<number>

  createExceptionItemAtomic(input: {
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
  }): Promise<{ readonly item: ExceptionItemView; readonly deduplicated: boolean }>

  updateExceptionItemAtomic(input: {
    readonly exceptionId: string
    readonly allowedCompanyIds: readonly string[]
    readonly status?: ExceptionStatus
    readonly ownerStaffId?: string | null
    readonly dueAt?: Date | null
    readonly nextAction?: string | null
    readonly lastCustomerUpdate?: string | null
    readonly actorId: string
    readonly requestId: string
  }): Promise<ExceptionItemView>

  getFulfilmentOverviewForCompanies(input: {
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
  }>
}
