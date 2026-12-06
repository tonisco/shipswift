"use client"

import { AlertTriangle, ArrowRight, CheckCircle2, Clock, FileEdit, XCircle } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type FormEvent, useRef, useState } from "react"

import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  AddressView,
  BookingChangeRequestView,
  BookingView,
  CarrierView,
} from "@/server/modules/fulfilment/domain/fulfilment"

function formatMoney(currency: string, minor: number): string {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`
}

function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "Not set"
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return "Not set"
  return date.toLocaleDateString("en-US", { dateStyle: "medium" })
}

function bookingBadgeClass(status: string): string {
  switch (status) {
    case "confirmed":
    case "approved":
      return "border-emerald-200 bg-emerald-50 text-emerald-900"
    case "awaiting_carrier_confirmation":
    case "pending_review":
      return "border-amber-200 bg-amber-50 text-amber-900"
    case "rejected":
    case "cancelled":
    case "declined":
      return "border-red-200 bg-red-50 text-red-900"
    default:
      return "border-border bg-surface text-navy"
  }
}

function generateIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function BookingDetailView({
  portal,
  initialBooking,
  carriers,
  addresses,
  canEditCustomerDetails,
  canConfirmOrReject,
}: {
  readonly portal: "client" | "admin"
  readonly initialBooking: BookingView
  readonly carriers: readonly CarrierView[]
  readonly addresses: readonly AddressView[]
  readonly canEditCustomerDetails: boolean
  readonly canConfirmOrReject: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [booking, setBooking] = useState(initialBooking)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const [contactName, setContactName] = useState(booking.contactName ?? "")
  const [contactEmail, setContactEmail] = useState(booking.contactEmail ?? "")
  const [contactPhone, setContactPhone] = useState(booking.contactPhone ?? "")
  const [collectionAddressId, setCollectionAddressId] = useState("")
  const [deliveryAddressId, setDeliveryAddressId] = useState("")
  const [handlingInstructions, setHandlingInstructions] = useState(
    booking.handlingInstructions ?? "",
  )

  const [carrierId, setCarrierId] = useState(carriers[0]?.id ?? "")
  const [carrierReference, setCarrierReference] = useState("")
  const [estimatedArrivalAt, setEstimatedArrivalAt] = useState("")
  const [rejectReason, setRejectReason] = useState("")

  const confirmKeyRef = useRef<string | null>(null)

  async function handleSaveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setSubmitting(true)
    try {
      const updated = await webApiFetch<BookingView>(`/bookings/${booking.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...(contactName.trim() ? { contactName: contactName.trim() } : {}),
          ...(contactEmail.trim() ? { contactEmail: contactEmail.trim() } : {}),
          contactPhone: contactPhone.trim() || null,
          handlingInstructions: handlingInstructions.trim() || null,
          ...(collectionAddressId ? { collectionAddressId } : {}),
          ...(deliveryAddressId ? { deliveryAddressId } : {}),
        }),
      })
      setBooking(updated)
      setMessage("Booking contact and address snapshots saved.")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to save booking details.")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleConfirmBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setSubmitting(true)
    if (!confirmKeyRef.current) {
      confirmKeyRef.current = generateIdempotencyKey("confirm")
    }
    try {
      const result = await webApiFetch<{
        bookingId: string
        shipmentId: string
        shipmentReference: string
      }>(`/bookings/${booking.id}/confirm`, {
        method: "POST",
        headers: { "Idempotency-Key": confirmKeyRef.current },
        body: JSON.stringify({
          carrierId,
          carrierReference: carrierReference.trim(),
          estimatedArrivalAt: estimatedArrivalAt || null,
        }),
      })
      const refreshed = await webApiFetch<BookingView>(`/bookings/${booking.id}`)
      setBooking(refreshed)
      setMessage(`Carrier confirmation recorded. Shipment ${result.shipmentReference} created.`)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to confirm booking.")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRejectBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setSubmitting(true)
    try {
      const updated = await webApiFetch<BookingView>(`/bookings/${booking.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason.trim() }),
      })
      setBooking(updated)
      setMessage("Booking marked as rejected by carrier.")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to reject booking.")
    } finally {
      setSubmitting(false)
    }
  }

  const isActive = booking.status !== "rejected" && booking.status !== "cancelled"

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
                {booking.reference}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold capitalize ${bookingBadgeClass(booking.status)}`}
              >
                {booking.status.replaceAll("_", " ")}
              </span>
            </div>
            <h2 className="text-2xl font-bold text-navy">
              {booking.origin} → {booking.destination}
            </h2>
            <p className="text-xs text-muted-foreground">
              {booking.service}
              {booking.companyName ? ` · ${booking.companyName}` : ""} · Quote{" "}
              {booking.quoteReference}
            </p>
          </div>
          <div className="text-right">
            <div className="text-lg font-bold text-navy">
              {formatMoney(booking.currency, booking.agreedSellingMinor)}
            </div>
            {booking.carrierReference ? (
              <div className="text-xs text-muted-foreground">
                Carrier ref: <strong>{booking.carrierReference}</strong>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">Awaiting carrier confirmation</div>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
          <Link
            href={`${base}/quotes/${booking.quoteRequestId}`}
            className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
          >
            View source quote
          </Link>
          {booking.replacementBookingId ? (
            <Link
              href={`${base}/bookings/${booking.replacementBookingId}`}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Open replacement booking {booking.replacementBookingReference}</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          ) : null}
          {booking.replacesBookingId ? (
            <Link
              href={`${base}/bookings/${booking.replacesBookingId}`}
              className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
            >
              View closed rejected booking
            </Link>
          ) : null}
          {booking.shipmentId ? (
            <>
              <Link
                href={`${base}/bookings/${booking.id}/confirmation`}
                className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
              >
                Confirmation record
              </Link>
              <Link
                href={`${base}/shipments/${booking.shipmentId}`}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep hover:bg-orange-hover"
              >
                <span>Open shipment {booking.shipmentReference}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </>
          ) : null}
          {portal === "client" && isActive ? (
            <>
              <Link
                href={`/client/bookings/${booking.id}/amendment`}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
              >
                <FileEdit className="size-3.5" aria-hidden="true" />
                <span>Request amendment</span>
              </Link>
              <Link
                href={`/client/bookings/${booking.id}/cancellation`}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-900 hover:bg-red-100"
              >
                <XCircle className="size-3.5" aria-hidden="true" />
                <span>Request cancellation</span>
              </Link>
            </>
          ) : null}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {message ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
          <span>{message}</span>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
        <div className="space-y-6">
          {canConfirmOrReject && booking.status === "awaiting_carrier_confirmation" ? (
            <div className="space-y-6">
              <form
                onSubmit={handleConfirmBooking}
                className="space-y-4 rounded-xl border border-border bg-white p-6"
              >
                <div>
                  <h3 className="text-base font-bold text-navy">Record carrier confirmation</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Confirming assigns a carrier reference and atomically creates one shipment.
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label htmlFor="confirm-carrier" className="text-xs font-bold text-navy">
                      Carrier partner
                    </label>
                    <select
                      id="confirm-carrier"
                      value={carrierId}
                      onChange={(e) => setCarrierId(e.target.value)}
                      required
                      className="min-h-11 w-full rounded-md border border-border bg-white px-3 text-sm"
                    >
                      {carriers.map((carrier) => (
                        <option key={carrier.id} value={carrier.id}>
                          {carrier.name} ({carrier.service})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="confirm-ref" className="text-xs font-bold text-navy">
                      Carrier booking reference
                    </label>
                    <input
                      id="confirm-ref"
                      type="text"
                      value={carrierReference}
                      onChange={(e) => setCarrierReference(e.target.value)}
                      placeholder="MAEU-984512"
                      required
                      className="min-h-11 w-full rounded-md border border-border px-3 text-sm"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="confirm-eta" className="text-xs font-bold text-navy">
                    Estimated arrival (optional)
                  </label>
                  <input
                    id="confirm-eta"
                    type="date"
                    value={estimatedArrivalAt}
                    onChange={(e) => setEstimatedArrivalAt(e.target.value)}
                    className="min-h-11 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || carriers.length === 0}
                  className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
                >
                  <span>
                    {submitting ? "Confirming booking..." : "Confirm booking & create shipment"}
                  </span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              </form>

              <form
                onSubmit={handleRejectBooking}
                className="space-y-4 rounded-xl border border-red-200 bg-white p-6"
              >
                <h3 className="text-base font-bold text-red-900">Record carrier rejection</h3>
                <div className="space-y-1">
                  <label htmlFor="reject-reason" className="text-xs font-bold text-navy">
                    Rejection reason
                  </label>
                  <textarea
                    id="reject-reason"
                    rows={3}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    required
                    placeholder="Vessel space unavailable on requested sailing."
                    className="w-full rounded-md border border-border p-3 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-10 items-center rounded-md border border-red-300 bg-red-50 px-4 py-2 text-xs font-bold text-red-900 hover:bg-red-100 disabled:opacity-60"
                >
                  Reject booking
                </button>
              </form>
            </div>
          ) : null}

          {canEditCustomerDetails && isActive ? (
            <form
              onSubmit={handleSaveDetails}
              className="space-y-4 rounded-xl border border-border bg-white p-6"
            >
              <div>
                <h3 className="text-base font-bold text-navy">Collection & delivery snapshots</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Selected addresses are copied as immutable snapshots onto this booking.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1">
                  <label htmlFor="bk-contact-name" className="text-xs font-bold text-navy">
                    Contact name
                  </label>
                  <input
                    id="bk-contact-name"
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="bk-contact-email" className="text-xs font-bold text-navy">
                    Contact email
                  </label>
                  <input
                    id="bk-contact-email"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="bk-contact-phone" className="text-xs font-bold text-navy">
                    Contact phone
                  </label>
                  <input
                    id="bk-contact-phone"
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
              </div>

              {addresses.length > 0 ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label htmlFor="bk-collection-addr" className="text-xs font-bold text-navy">
                      Apply saved collection address
                    </label>
                    <select
                      id="bk-collection-addr"
                      value={collectionAddressId}
                      onChange={(e) => setCollectionAddressId(e.target.value)}
                      className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
                    >
                      <option value="">Keep current snapshot</option>
                      {addresses.map((addr) => (
                        <option key={addr.id} value={addr.id}>
                          {addr.label} ({addr.city}, {addr.country})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="bk-delivery-addr" className="text-xs font-bold text-navy">
                      Apply saved delivery address
                    </label>
                    <select
                      id="bk-delivery-addr"
                      value={deliveryAddressId}
                      onChange={(e) => setDeliveryAddressId(e.target.value)}
                      className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
                    >
                      <option value="">Keep current snapshot</option>
                      {addresses.map((addr) => (
                        <option key={addr.id} value={addr.id}>
                          {addr.label} ({addr.city}, {addr.country})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}

              <div className="space-y-1">
                <label htmlFor="bk-instructions" className="text-xs font-bold text-navy">
                  Handling instructions
                </label>
                <textarea
                  id="bk-instructions"
                  rows={2}
                  value={handlingInstructions}
                  onChange={(e) => setHandlingInstructions(e.target.value)}
                  className="w-full rounded-md border border-border p-3 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-10 items-center rounded-md bg-navy px-4 py-2 text-xs font-bold text-white hover:bg-navy-deep disabled:opacity-60"
              >
                Save booking details
              </button>
            </form>
          ) : null}
        </div>

        <aside aria-label="Booking metadata" className="space-y-6">
          <div className="rounded-xl border border-border bg-white p-6">
            <h3 className="text-sm font-bold text-navy">Booking state & snapshots</h3>
            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Status</dt>
                <dd className="font-semibold text-navy capitalize">
                  {booking.status.replaceAll("_", " ")}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Carrier</dt>
                <dd className="font-semibold text-navy">{booking.carrierName ?? "Unassigned"}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Confirmed on</dt>
                <dd className="font-semibold text-navy">{formatDate(booking.confirmedAt)}</dd>
              </div>
              {booking.rejectionReason ? (
                <div className="rounded-md border border-red-200 bg-red-50 p-2.5 text-red-900">
                  <strong>Rejection reason:</strong> {booking.rejectionReason}
                </div>
              ) : null}
              {booking.collectionAddressSnapshot ? (
                <div className="rounded-md border border-border bg-surface p-2.5">
                  <div className="font-bold text-navy">Collection snapshot</div>
                  <div className="mt-1 text-muted-foreground">
                    {booking.collectionAddressSnapshot.companyName} ·{" "}
                    {booking.collectionAddressSnapshot.streetLine1},{" "}
                    {booking.collectionAddressSnapshot.city}
                  </div>
                </div>
              ) : null}
              {booking.deliveryAddressSnapshot ? (
                <div className="rounded-md border border-border bg-surface p-2.5">
                  <div className="font-bold text-navy">Delivery snapshot</div>
                  <div className="mt-1 text-muted-foreground">
                    {booking.deliveryAddressSnapshot.companyName} ·{" "}
                    {booking.deliveryAddressSnapshot.streetLine1},{" "}
                    {booking.deliveryAddressSnapshot.city}
                  </div>
                </div>
              ) : null}
            </dl>
          </div>
          {booking.cargoInvoices.length > 0 ? (
            <div className="rounded-xl border border-border bg-white p-6">
              <h3 className="text-sm font-bold text-navy">Cargo invoices</h3>
              <ul className="mt-3 space-y-2 text-xs">
                {booking.cargoInvoices.map((ci) => (
                  <li key={ci.id} className="rounded-md border border-border bg-surface p-2.5">
                    <div className="flex justify-between gap-2 font-bold text-navy">
                      <span>{ci.reference}</span>
                      <span className="capitalize">{ci.status.replaceAll("_", " ")}</span>
                    </div>
                    <p className="mt-1 text-muted-foreground">
                      {ci.declaredCartonCount} cartons · {ci.goodsSummary}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  )
}

export function BookingConfirmationView({
  portal,
  booking,
}: {
  readonly portal: "client" | "admin"
  readonly booking: BookingView
}) {
  const base = `/${portal}`
  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-white p-8">
        <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
          {booking.status === "confirmed"
            ? "Carrier booking confirmed"
            : "Booking confirmation status"}
        </span>
        <h2 className="mt-2 text-2xl font-bold text-navy">
          {booking.status === "confirmed"
            ? `Booking ${booking.reference} is confirmed`
            : `Booking ${booking.reference} (${booking.status.replaceAll("_", " ")})`}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {booking.status === "confirmed"
            ? "Operations recorded carrier confirmation and initialized the linked shipment record."
            : "This booking has not been confirmed by a carrier yet."}
        </p>

        <dl className="mt-6 grid gap-4 border-t border-border pt-6 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Carrier</dt>
            <dd className="mt-1 font-bold text-navy">{booking.carrierName ?? "Pending"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Carrier reference</dt>
            <dd className="mt-1 font-bold text-navy">{booking.carrierReference ?? "Pending"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Shipment reference</dt>
            <dd className="mt-1 font-bold text-navy">
              {booking.shipmentReference ?? "Not created"}
            </dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-wrap gap-3">
          {booking.replacementBookingId ? (
            <Link
              href={`${base}/bookings/${booking.replacementBookingId}`}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Open replacement booking {booking.replacementBookingReference}</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          ) : null}
          {booking.replacesBookingId ? (
            <Link
              href={`${base}/bookings/${booking.replacesBookingId}`}
              className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
            >
              View closed rejected booking
            </Link>
          ) : null}
          {booking.shipmentId ? (
            <Link
              href={`${base}/shipments/${booking.shipmentId}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>View shipment {booking.shipmentReference}</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          ) : null}
          <Link
            href={`${base}/bookings/${booking.id}`}
            className="inline-flex min-h-11 items-center rounded-md border border-border bg-white px-5 py-2.5 text-xs font-bold text-navy hover:bg-slate-50"
          >
            Back to booking
          </Link>
        </div>
      </div>
    </div>
  )
}

export function BookingChangeFormView({
  portal,
  booking,
  type,
}: {
  readonly portal: "client" | "admin"
  readonly booking: BookingView
  readonly type: "amendment" | "cancellation"
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [requestedPickupDate, setRequestedPickupDate] = useState("")
  const [requestedDestination, setRequestedDestination] = useState(booking.destination)
  const [reason, setReason] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keyRef = useRef<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    if (!keyRef.current) {
      keyRef.current = generateIdempotencyKey(type)
    }
    try {
      const endpoint =
        type === "amendment"
          ? `/bookings/${booking.id}/amendments`
          : `/bookings/${booking.id}/cancellations`
      await webApiFetch<BookingChangeRequestView>(endpoint, {
        method: "POST",
        headers: { "Idempotency-Key": keyRef.current },
        body: JSON.stringify(
          type === "amendment"
            ? {
                requestedPickupDate: requestedPickupDate || null,
                requestedDestination: requestedDestination.trim() || null,
                reason: reason.trim(),
              }
            : { reason: reason.trim() },
        ),
      })
      router.push(`${base}/booking-requests`)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to submit request.")
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-white p-6">
        <div className="text-xs font-bold tracking-wider text-orange-text uppercase">
          {booking.reference}
        </div>
        <h2 className="mt-1 text-xl font-bold text-navy">
          {type === "amendment" ? "Request booking amendment" : "Request booking cancellation"}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {booking.origin} → {booking.destination} · Changes apply only after operations review.
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-border bg-white p-6"
      >
        {type === "amendment" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="amend-date" className="text-xs font-bold text-navy">
                Requested pickup date
              </label>
              <input
                id="amend-date"
                type="date"
                value={requestedPickupDate}
                onChange={(e) => setRequestedPickupDate(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border px-3 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="amend-dest" className="text-xs font-bold text-navy">
                Requested destination
              </label>
              <input
                id="amend-dest"
                type="text"
                value={requestedDestination}
                onChange={(e) => setRequestedDestination(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border px-3 text-sm"
              />
            </div>
          </div>
        ) : null}

        <div className="space-y-1">
          <label htmlFor="change-reason" className="text-xs font-bold text-navy">
            Reason for {type}
          </label>
          <textarea
            id="change-reason"
            rows={4}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            className="w-full rounded-md border border-border p-3 text-sm"
          />
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
          >
            <span>{submitting ? "Submitting request..." : `Submit ${type} request`}</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
          <Link
            href={`${base}/bookings/${booking.id}`}
            className="inline-flex min-h-11 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  )
}

export function BookingRequestsDirectoryView({
  portal,
  initialRequests,
  canDecide,
}: {
  readonly portal: "client" | "admin"
  readonly initialRequests: readonly BookingChangeRequestView[]
  readonly canDecide: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [requests, setRequests] = useState(initialRequests)
  const [decisionMap, setDecisionMap] = useState<
    Record<string, { decision: "approved" | "declined"; reason: string; carrierOutcome: string }>
  >({})
  const [error, setError] = useState<string | null>(null)
  const [submittingId, setSubmittingId] = useState<string | null>(null)

  async function handleDecide(requestId: string) {
    const entry = decisionMap[requestId] ?? {
      decision: "approved",
      reason: "Confirmed with carrier.",
      carrierOutcome: "",
    }
    setError(null)
    setSubmittingId(requestId)
    try {
      const updated = await webApiFetch<BookingChangeRequestView>(
        `/booking-requests/${requestId}/decision`,
        {
          method: "POST",
          headers: { "Idempotency-Key": generateIdempotencyKey(`decide-${requestId}`) },
          body: JSON.stringify({
            decision: entry.decision,
            decisionReason: entry.reason.trim(),
            carrierOutcome: entry.carrierOutcome.trim() || null,
          }),
        },
      )
      setRequests((prev) => prev.map((r) => (r.id === requestId ? updated : r)))
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to decide change request.")
    } finally {
      setSubmittingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {requests.length === 0 ? (
        <div className="rounded-xl border border-border bg-white p-8 text-center">
          <Clock className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
          <h2 className="mt-3 text-base font-bold text-navy">No booking change requests</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Amendment and cancellation requests submitted on active bookings appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {requests.map((item) => {
            const draft = decisionMap[item.id] ?? {
              decision: "approved" as const,
              reason: "",
              carrierOutcome: "",
            }
            return (
              <div key={item.id} className="space-y-4 rounded-xl border border-border bg-white p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-orange-text uppercase">
                        {item.reference}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold capitalize ${bookingBadgeClass(item.status)}`}
                      >
                        {item.status.replaceAll("_", " ")}
                      </span>
                    </div>
                    <h3 className="mt-1 text-base font-bold text-navy capitalize">
                      {item.type} · Booking {item.bookingReference}
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground">{item.reason}</p>
                    {item.requestedDestination || item.requestedPickupDate ? (
                      <p className="mt-1 text-xs text-navy">
                        {item.requestedDestination
                          ? `Requested destination: ${item.requestedDestination}. `
                          : ""}
                        {item.requestedPickupDate
                          ? `Requested pickup: ${formatDate(item.requestedPickupDate)}.`
                          : ""}
                      </p>
                    ) : null}
                  </div>
                  <Link
                    href={`${base}/bookings/${item.bookingId}`}
                    className="text-xs font-bold text-navy hover:underline"
                  >
                    Open booking →
                  </Link>
                </div>

                {item.decisionReason ? (
                  <div className="rounded-lg border border-border bg-surface p-3 text-xs text-navy">
                    <strong>Decision note:</strong> {item.decisionReason}
                    {item.carrierOutcome ? ` · Carrier outcome: ${item.carrierOutcome}` : ""}
                  </div>
                ) : null}

                {canDecide && item.status === "pending_review" ? (
                  <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-5">
                    <select
                      aria-label={`Decision for ${item.reference}`}
                      value={draft.decision}
                      onChange={(e) =>
                        setDecisionMap((prev) => ({
                          ...prev,
                          [item.id]: {
                            ...draft,
                            decision: e.target.value as "approved" | "declined",
                          },
                        }))
                      }
                      className="min-h-10 rounded-md border border-border bg-white px-3 text-xs"
                    >
                      <option value="approved">Approve</option>
                      <option value="declined">Decline</option>
                    </select>
                    <input
                      type="text"
                      aria-label={`Decision reason for ${item.reference}`}
                      placeholder="Decision reason"
                      value={draft.reason}
                      onChange={(e) =>
                        setDecisionMap((prev) => ({
                          ...prev,
                          [item.id]: { ...draft, reason: e.target.value },
                        }))
                      }
                      className="min-h-10 rounded-md border border-border px-3 text-xs sm:col-span-2"
                    />
                    <input
                      type="text"
                      aria-label={`Carrier outcome for ${item.reference}`}
                      placeholder="Carrier outcome (optional)"
                      value={draft.carrierOutcome}
                      onChange={(e) =>
                        setDecisionMap((prev) => ({
                          ...prev,
                          [item.id]: { ...draft, carrierOutcome: e.target.value },
                        }))
                      }
                      className="min-h-10 rounded-md border border-border px-3 text-xs"
                    />
                    <button
                      type="button"
                      disabled={submittingId === item.id || draft.reason.trim().length < 3}
                      onClick={() => void handleDecide(item.id)}
                      className="inline-flex min-h-10 items-center justify-center rounded-md bg-orange px-4 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
                    >
                      {submittingId === item.id ? "Saving..." : "Record decision"}
                    </button>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
