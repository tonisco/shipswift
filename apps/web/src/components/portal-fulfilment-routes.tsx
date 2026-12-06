import { notFound, redirect } from "next/navigation"
import { Suspense } from "react"

import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import {
  getBookingForActor,
  getDeliveryForActor,
  getPickupForActor,
  getShipmentForActor,
  listAddressesForActor,
  listBookingChangeRequestsForActor,
  listCarriersForActor,
  listNotificationsForActor,
  listPickupsForActor,
  listShipmentsForActor,
} from "@/server/modules/fulfilment/application/use-cases"
import {
  findActiveMembership,
  isStaffAssignedToCompany,
} from "@/server/modules/identity/domain/access"
import { AuthorizationError, NotFoundError } from "@/server/modules/identity/domain/errors"

import {
  BookingChangeFormView,
  BookingConfirmationView,
  BookingDetailView,
  BookingRequestsDirectoryView,
} from "./fulfilment-bookings-views"
import {
  AddressesManagerView,
  NotificationsInboxView,
  PickupDetailView,
  PickupsDirectoryView,
  ShipmentDeliveryView,
} from "./fulfilment-ops-views"
import {
  AdminShipmentUpdateView,
  ShipmentDetailView,
  ShipmentsDirectoryView,
} from "./fulfilment-shipments-views"
import { PortalPageFrame } from "./portal-page-frame"

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const SUSPENSE_FALLBACK = (
  <div className="flex min-h-screen items-center justify-center bg-surface text-sm font-medium text-muted-foreground">
    Loading workspace...
  </div>
)

function assertRouteUuid(value: string): void {
  if (!UUID_REGEX.test(value)) {
    notFound()
  }
}

function getDefaultUtcPickupDate(): string {
  const tomorrow = new Date()
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  return tomorrow.toISOString().slice(0, 10)
}

function getDefaultUtcDateTimeLocal(): string {
  return new Date().toISOString().slice(0, 16)
}

async function runPortalRead<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof AuthorizationError) {
      redirect("/access-denied")
    }
    if (error instanceof NotFoundError) {
      notFound()
    }
    throw error
  }
}

async function PortalBookingDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ bookingId: string }>
}) {
  const { bookingId } = await params
  assertRouteUuid(bookingId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/bookings/${bookingId}`}
      title="Booking details"
      subtitle="Inspect booking confirmation status, carrier assignment, and address snapshots."
      render={async (actor) => {
        const repo = createFulfilmentRepo()
        const booking = await runPortalRead(() => getBookingForActor(repo, actor, bookingId))
        const isOps =
          portal === "admin" &&
          actor.staffRole === "operations" &&
          isStaffAssignedToCompany(actor, booking.companyId)
        const isCustomerMember = Boolean(findActiveMembership(actor, booking.companyId))

        const [carriers, addresses] = await Promise.all([
          isOps ? listCarriersForActor(repo, actor, "active") : Promise.resolve([]),
          isCustomerMember ? listAddressesForActor(repo, actor) : Promise.resolve([]),
        ])

        return (
          <BookingDetailView
            portal={portal}
            initialBooking={booking}
            carriers={carriers}
            addresses={addresses}
            canEditCustomerDetails={isCustomerMember}
            canConfirmOrReject={isOps}
          />
        )
      }}
    />
  )
}

export function PortalBookingDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ bookingId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalBookingDetailInner {...props} />
    </Suspense>
  )
}

async function PortalBookingConfirmationInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ bookingId: string }>
}) {
  const { bookingId } = await params
  assertRouteUuid(bookingId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/bookings/${bookingId}/confirmation`}
      title="Booking confirmation"
      subtitle="Carrier confirmation status and linked shipment record."
      render={async (actor) => {
        const booking = await runPortalRead(() =>
          getBookingForActor(createFulfilmentRepo(), actor, bookingId),
        )
        return <BookingConfirmationView portal={portal} booking={booking} />
      }}
    />
  )
}

export function PortalBookingConfirmationPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ bookingId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalBookingConfirmationInner {...props} />
    </Suspense>
  )
}

async function PortalBookingChangeInner({
  portal,
  params,
  type,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ bookingId: string }>
  readonly type: "amendment" | "cancellation"
}) {
  const { bookingId } = await params
  assertRouteUuid(bookingId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/bookings/${bookingId}/${type}`}
      title={type === "amendment" ? "Booking amendment" : "Booking cancellation"}
      subtitle={
        portal === "admin"
          ? "Review customer change requests and record operations decisions."
          : "Requests stay pending until operations reviews carrier feasibility."
      }
      render={async (actor) => {
        const repo = createFulfilmentRepo()
        if (portal === "admin") {
          const [booking, page] = await Promise.all([
            runPortalRead(() => getBookingForActor(repo, actor, bookingId)),
            runPortalRead(() => listBookingChangeRequestsForActor(repo, actor, { limit: 50 })),
          ])
          const matching = page.items.filter(
            (item) => item.bookingId === booking.id && item.type === type,
          )
          return (
            <BookingRequestsDirectoryView
              portal="admin"
              initialRequests={matching}
              canDecide={actor.staffRole === "operations"}
            />
          )
        }
        const booking = await runPortalRead(() => getBookingForActor(repo, actor, bookingId))
        return <BookingChangeFormView portal={portal} booking={booking} type={type} />
      }}
    />
  )
}

export function PortalBookingChangePage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ bookingId: string }>
  readonly type: "amendment" | "cancellation"
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalBookingChangeInner {...props} />
    </Suspense>
  )
}

export function PortalBookingRequestsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/booking-requests`}
      title="Booking change requests"
      subtitle="Track amendment and cancellation requests across active bookings."
      render={async (actor) => {
        const page = await runPortalRead(() =>
          listBookingChangeRequestsForActor(createFulfilmentRepo(), actor, { limit: 50 }),
        )
        return (
          <BookingRequestsDirectoryView
            portal={portal}
            initialRequests={page.items}
            canDecide={portal === "admin" && actor.staffRole === "operations"}
          />
        )
      }}
    />
  )
}

async function PortalShipmentsInner({
  portal,
  searchParams,
}: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ q?: string }>
}) {
  const { q } = await searchParams
  const initialQuery = q ?? ""
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/shipments`}
      title="Shipments"
      subtitle="Active lanes, chronological milestones, intake inspections, and delivery status."
      render={async (actor) => {
        const page = await runPortalRead(() =>
          listShipmentsForActor(createFulfilmentRepo(), actor, {
            search: initialQuery || undefined,
            limit: 25,
          }),
        )
        return (
          <ShipmentsDirectoryView
            portal={portal}
            initialShipments={page.items}
            initialNextCursor={page.nextCursor}
            initialQuery={initialQuery}
          />
        )
      }}
    />
  )
}

export function PortalShipmentsPage(props: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ q?: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalShipmentsInner {...props} />
    </Suspense>
  )
}

async function PortalShipmentDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ shipmentId: string }>
}) {
  const { shipmentId } = await params
  assertRouteUuid(shipmentId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/shipments/${shipmentId}`}
      title="Shipment details"
      subtitle="Party-scoped milestones, origin cargo intake, pickups, and delivery status."
      render={async (actor) => {
        const shipment = await runPortalRead(() =>
          getShipmentForActor(createFulfilmentRepo(), actor, shipmentId),
        )
        const canManageOps =
          portal === "admin" &&
          actor.staffRole === "operations" &&
          isStaffAssignedToCompany(actor, shipment.companyId)
        const viewerCompanyId =
          actor.activeCompanyId ??
          actor.memberships.find((m) => m.status === "active")?.companyId ??
          null
        return (
          <ShipmentDetailView
            portal={portal}
            initialShipment={shipment}
            canManageOps={canManageOps}
            viewerCompanyId={viewerCompanyId}
          />
        )
      }}
    />
  )
}

export function PortalShipmentDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ shipmentId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalShipmentDetailInner {...props} />
    </Suspense>
  )
}

async function AdminShipmentUpdateInner({
  params,
}: {
  readonly params: Promise<{ shipmentId: string }>
}) {
  const { shipmentId } = await params
  assertRouteUuid(shipmentId)
  return (
    <PortalPageFrame
      portal="admin"
      nextPath={`/admin/shipments/${shipmentId}/update`}
      title="Update shipment milestone"
      subtitle="Record chronological milestones, internal notes, and carrier assignment."
      render={async (actor) => {
        const repo = createFulfilmentRepo()
        const shipment = await runPortalRead(() => getShipmentForActor(repo, actor, shipmentId))
        if (
          actor.staffRole !== "operations" ||
          !isStaffAssignedToCompany(actor, shipment.companyId)
        ) {
          redirect("/access-denied")
        }
        const carriers = await listCarriersForActor(repo, actor, "active")
        return <AdminShipmentUpdateView shipment={shipment} carriers={carriers} />
      }}
    />
  )
}

export function AdminShipmentUpdatePage(props: {
  readonly params: Promise<{ shipmentId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <AdminShipmentUpdateInner {...props} />
    </Suspense>
  )
}

export function PortalPickupsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/pickups`}
      title="Pickups"
      subtitle="Schedule loading windows and coordinate site collection contacts."
      render={async (actor) => {
        const repo = createFulfilmentRepo()
        const [pickupsPage, shipmentsPage, addresses] = await runPortalRead(() =>
          Promise.all([
            listPickupsForActor(repo, actor, { limit: 50 }),
            listShipmentsForActor(repo, actor, { limit: 25 }),
            listAddressesForActor(repo, actor),
          ]),
        )
        const defaultScheduledDate = getDefaultUtcPickupDate()
        return (
          <PickupsDirectoryView
            portal={portal}
            initialPickups={pickupsPage.items}
            shipments={shipmentsPage.items}
            addresses={addresses}
            defaultScheduledDate={defaultScheduledDate}
          />
        )
      }}
    />
  )
}

async function PortalPickupDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ pickupId: string }>
}) {
  const { pickupId } = await params
  assertRouteUuid(pickupId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/pickups/${pickupId}`}
      title="Pickup details"
      subtitle="Collection window, site contact, and execution status."
      render={async (actor) => {
        const pickup = await runPortalRead(() =>
          getPickupForActor(createFulfilmentRepo(), actor, pickupId),
        )
        const canUpdateStatus =
          portal === "admin" &&
          actor.staffRole === "operations" &&
          isStaffAssignedToCompany(actor, pickup.companyId)
        return (
          <PickupDetailView
            portal={portal}
            initialPickup={pickup}
            canUpdateStatus={canUpdateStatus}
          />
        )
      }}
    />
  )
}

export function PortalPickupDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ pickupId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalPickupDetailInner {...props} />
    </Suspense>
  )
}

async function PortalShipmentDeliveryInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ shipmentId: string }>
}) {
  const { shipmentId } = await params
  assertRouteUuid(shipmentId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/shipments/${shipmentId}/delivery`}
      title="Delivery handoff"
      subtitle="Destination confirmation, observed condition, and exception tracking."
      render={async (actor) => {
        const repo = createFulfilmentRepo()
        const [shipment, delivery] = await runPortalRead(async () => {
          const s = await getShipmentForActor(repo, actor, shipmentId)
          const d = await getDeliveryForActor(repo, actor, shipmentId)
          return [s, d] as const
        })
        const canRecordDelivery =
          portal === "admin" &&
          actor.staffRole === "operations" &&
          isStaffAssignedToCompany(actor, shipment.companyId)
        const defaultDeliveredAt = getDefaultUtcDateTimeLocal()
        return (
          <ShipmentDeliveryView
            portal={portal}
            shipment={shipment}
            initialDelivery={delivery}
            canRecordDelivery={canRecordDelivery}
            defaultDeliveredAt={defaultDeliveredAt}
          />
        )
      }}
    />
  )
}

export function PortalShipmentDeliveryPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ shipmentId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalShipmentDeliveryInner {...props} />
    </Suspense>
  )
}

export function PortalAddressesPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/addresses`}
      title="Saved addresses"
      subtitle="Collection and receiving contacts. Edits never alter past booking snapshots."
      render={async (actor) => {
        const addresses = await runPortalRead(() =>
          listAddressesForActor(createFulfilmentRepo(), actor),
        )
        return <AddressesManagerView initialAddresses={addresses} />
      }}
    />
  )
}

export function PortalNotificationsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/notifications`}
      title="Notifications"
      subtitle="Scoped activity alerts across quotes, bookings, pickups, and deliveries."
      render={async (actor) => {
        const page = await runPortalRead(() =>
          listNotificationsForActor(createFulfilmentRepo(), actor, { limit: 50 }),
        )
        return (
          <NotificationsInboxView
            portal={portal}
            initialNotifications={page.items}
            initialUnreadCount={page.unreadCount}
          />
        )
      }}
    />
  )
}
