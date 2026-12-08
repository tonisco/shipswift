import { z } from "zod"

import { SERVICE_MODES } from "./common"

export const BOOKING_STATUSES = [
  "awaiting_carrier_confirmation",
  "confirmed",
  "rejected",
  "cancelled",
] as const

export const CARRIER_STATUSES = ["active", "paused"] as const

export const SHIPMENT_STATUSES = [
  "booked",
  "awaiting_pickup",
  "in_transit",
  "customs_review",
  "delivered",
  "cancelled",
  "rejected_at_intake",
] as const

export const SHIPMENT_PARTY_ROLES = ["sender", "recipient", "payer"] as const

export const PICKUP_STATUSES = [
  "requested",
  "scheduled",
  "collected",
  "missed",
  "cancelled",
] as const

export const PICKUP_WINDOWS = ["09:00–12:00", "12:00–15:00", "15:00–18:00"] as const

export const DELIVERY_CONDITIONS = [
  "received_in_good_condition",
  "packaging_issue_noted",
  "damage_reported",
  "shortage_reported",
] as const

export const CARGO_INVOICE_STATUSES = [
  "draft",
  "submitted",
  "accepted_at_intake",
  "rejected_at_intake",
] as const

export const INTAKE_CONDITIONS = ["intact", "damaged", "shortage", "discrepancy"] as const

export const BOOKING_CHANGE_TYPES = ["amendment", "cancellation"] as const
export const BOOKING_CHANGE_STATUSES = ["pending_review", "approved", "declined"] as const

export const EXCEPTION_TYPES = [
  "overdue_carrier_confirmation",
  "missed_pickup",
  "intake_rejection",
  "delivery_exception",
  "booking_change_pending",
  "document_quarantined",
  "unmatched_settlement",
] as const

export const EXCEPTION_STATUSES = ["open", "in_progress", "resolved"] as const

export const addressSnapshotSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  companyName: z.string().trim().min(1).max(150),
  contactName: z.string().trim().min(1).max(120),
  streetLine1: z.string().trim().min(2).max(200),
  city: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().max(30).nullable().optional(),
  country: z.string().trim().min(2).max(100),
  phone: z.string().trim().max(40).nullable().optional(),
})

export const publicTrackingLookupSchema = z.object({
  reference: z
    .string()
    .trim()
    .min(6, "Enter a valid shipment reference.")
    .max(40, "Shipment reference is too long.")
    .transform((val) => val.toUpperCase()),
})

export const updateBookingDetailsSchema = z.object({
  contactName: z.string().trim().min(2).max(120).optional(),
  contactEmail: z.string().trim().email().max(150).optional(),
  contactPhone: z.string().trim().max(40).nullable().optional(),
  preferredCollectionDate: z.string().trim().max(40).nullable().optional(),
  handlingInstructions: z.string().trim().max(1000).nullable().optional(),
  collectionAddressId: z.string().uuid().optional(),
  deliveryAddressId: z.string().uuid().optional(),
  collectionAddress: addressSnapshotSchema.optional(),
  deliveryAddress: addressSnapshotSchema.optional(),
  agreedSellingMinor: z.number().int().nonnegative().optional(),
  estimatedCostMinor: z.number().int().nonnegative().optional(),
})

export const confirmBookingSchema = z.object({
  carrierId: z.string().uuid("Select a valid carrier."),
  carrierReference: z.string().trim().min(3, "Enter the carrier booking reference.").max(100),
  estimatedArrivalAt: z.string().trim().max(40).nullable().optional(),
  nextMilestone: z.string().trim().max(160).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
})

export const rejectBookingSchema = z.object({
  reason: z.string().trim().min(5, "Provide a carrier rejection reason.").max(1000),
})

export const createBookingAmendmentSchema = z
  .object({
    requestedPickupDate: z.string().trim().max(40).nullable().optional(),
    requestedDestination: z.string().trim().min(2).max(120).nullable().optional(),
    reason: z.string().trim().min(5, "Explain why this amendment is requested.").max(1000),
  })
  .refine((value) => Boolean(value.requestedPickupDate || value.requestedDestination), {
    message: "Provide a requested pickup date or destination.",
    path: ["requestedPickupDate"],
  })

export const createBookingCancellationSchema = z.object({
  reason: z.string().trim().min(5, "Explain why cancellation is requested.").max(1000),
})

export const decideBookingChangeSchema = z.object({
  decision: z.enum(["approved", "declined"]),
  decisionReason: z.string().trim().min(3, "Provide a decision reason.").max(1000),
  carrierOutcome: z.string().trim().max(500).nullable().optional(),
})

export const recordShipmentEventSchema = z.object({
  status: z.enum(SHIPMENT_STATUSES),
  title: z.string().trim().min(2, "Enter a milestone title.").max(160),
  location: z.string().trim().max(160).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  internalNote: z.string().trim().max(1000).nullable().optional(),
  nextMilestone: z.string().trim().max(160).nullable().optional(),
  estimatedArrivalAt: z.string().trim().max(40).nullable().optional(),
  occurredAt: z.string().trim().min(8).optional(),
  externalEventId: z.string().trim().max(120).nullable().optional(),
})

export const updateShipmentAssignmentSchema = z.object({
  carrierId: z.string().uuid().nullable().optional(),
  assignedStaffId: z.string().min(1).max(120).nullable().optional(),
  estimatedArrivalAt: z.string().trim().max(40).nullable().optional(),
  nextMilestone: z.string().trim().max(160).nullable().optional(),
  parties: z
    .array(
      z.object({
        companyId: z.string().uuid(),
        role: z.enum(SHIPMENT_PARTY_ROLES),
        active: z.boolean().default(true),
      }),
    )
    .max(12)
    .optional(),
})

export const createCargoInvoiceSchema = z.object({
  declaredCartonCount: z
    .number()
    .int("Declared carton count must be a whole number.")
    .min(1, "Declare at least 1 carton.")
    .max(100000),
  goodsSummary: z.string().trim().min(2, "Describe the cargo goods.").max(300),
  declaredValueMinor: z.number().int().min(0).max(1_000_000_000).default(0),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((val) => val.toUpperCase())
    .default("USD"),
  submitImmediately: z.boolean().default(true),
  replacesInvoiceId: z.string().uuid().optional(),
})

export const updateCargoInvoiceSchema = z
  .object({
    declaredCartonCount: z
      .number()
      .int("Declared carton count must be a whole number.")
      .min(1, "Declare at least 1 carton.")
      .max(100000)
      .optional(),
    goodsSummary: z.string().trim().min(2, "Describe the cargo goods.").max(300).optional(),
    declaredValueMinor: z.number().int().min(0).max(1_000_000_000).optional(),
    currency: z
      .string()
      .trim()
      .length(3)
      .transform((val) => val.toUpperCase())
      .optional(),
    submit: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.declaredCartonCount !== undefined ||
      value.goodsSummary !== undefined ||
      value.declaredValueMinor !== undefined ||
      value.currency !== undefined ||
      value.submit !== undefined,
    { message: "Provide at least one cargo invoice update field." },
  )

export const recordIntakeInspectionSchema = z.object({
  cargoInvoiceId: z.string().uuid("Select a valid cargo invoice."),
  observedCartons: z.number().int().min(0).max(100000),
  condition: z.enum(INTAKE_CONDITIONS),
  reason: z.string().trim().max(1000).nullable().optional(),
  evidenceNotes: z.string().trim().max(1000).nullable().optional(),
  heldCartonsAction: z.string().trim().max(500).nullable().optional(),
})

export const createPickupSchema = z.object({
  shipmentId: z.string().uuid("Select a valid shipment."),
  scheduledDate: z.string().trim().min(8, "Select a pickup date."),
  windowLabel: z.string().trim().min(3, "Select a loading window.").max(60),
  timezone: z.string().trim().min(2).max(80).default("UTC"),
  addressId: z.string().uuid().optional(),
  address: addressSnapshotSchema.optional(),
  contactName: z.string().trim().min(2, "Enter site contact name.").max(120),
  contactPhone: z.string().trim().max(40).nullable().optional(),
  instructions: z.string().trim().max(1000).nullable().optional(),
})

export const updatePickupSchema = z.object({
  scheduledDate: z.string().trim().min(8).optional(),
  windowLabel: z.string().trim().min(3).max(60).optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  address: addressSnapshotSchema.optional(),
  contactName: z.string().trim().min(2).max(120).optional(),
  contactPhone: z.string().trim().max(40).nullable().optional(),
  instructions: z.string().trim().max(1000).nullable().optional(),
  status: z.enum(PICKUP_STATUSES).optional(),
})

export const recordDeliverySchema = z.object({
  receivedByName: z.string().trim().min(2, "Enter the receiver name.").max(120),
  deliveredAt: z.string().trim().min(8, "Enter the delivery timestamp."),
  timezone: z.string().trim().min(2).max(80).default("UTC"),
  condition: z.enum(DELIVERY_CONDITIONS),
  expectedPackages: z.number().int().min(1).max(100000).optional(),
  observedPackages: z.number().int().min(0).max(100000),
  evidenceNotes: z.string().trim().max(1000).nullable().optional(),
  evidenceReference: z.string().trim().max(300).nullable().optional(),
})

export const createCarrierSchema = z.object({
  name: z.string().trim().min(2, "Enter carrier name.").max(120),
  service: z.enum(SERVICE_MODES),
  contactEmail: z
    .string()
    .trim()
    .email("Enter a valid carrier contact email.")
    .max(150)
    .nullable()
    .optional(),
})

export const updateCarrierSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  service: z.enum(SERVICE_MODES).optional(),
  contactEmail: z.string().trim().email().max(150).nullable().optional(),
  status: z.enum(CARRIER_STATUSES).optional(),
})

export const createExceptionSchema = z.object({
  companyId: z.string().uuid(),
  bookingId: z.string().uuid().optional(),
  shipmentId: z.string().uuid().optional(),
  exceptionType: z.enum(EXCEPTION_TYPES),
  reason: z.string().trim().min(3).max(1000),
  dueAt: z.string().trim().max(40).nullable().optional(),
  nextAction: z.string().trim().max(500).nullable().optional(),
  lastCustomerUpdate: z.string().trim().max(500).nullable().optional(),
})

export const updateExceptionSchema = z.object({
  status: z.enum(EXCEPTION_STATUSES).optional(),
  ownerStaffId: z.string().min(1).max(120).nullable().optional(),
  dueAt: z.string().trim().max(40).nullable().optional(),
  nextAction: z.string().trim().max(500).nullable().optional(),
  lastCustomerUpdate: z.string().trim().max(500).nullable().optional(),
})

export function isShipmentDispatchReady(input: {
  readonly isReplacementShipment: boolean
  readonly hasAcceptedReplacementIntake: boolean
}): boolean {
  return !input.isReplacementShipment || input.hasAcceptedReplacementIntake
}
