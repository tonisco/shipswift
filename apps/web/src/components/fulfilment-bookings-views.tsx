"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, FileEdit, XCircle } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useRef, useState } from "react"
import { useForm } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { FormSelectField, FormTextareaField, FormTextField } from "@/components/ui/form-field"
import {
  confirmBookingSchema,
  createBookingCancellationSchema,
  decideBookingChangeSchema,
  rejectBookingSchema,
} from "@/contracts/fulfilment"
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

const bookingDetailsFormSchema = z.object({
  contactName: z.string().max(120),
  contactEmail: z.string().max(150),
  contactPhone: z.string().max(40),
  collectionAddressId: z.string(),
  deliveryAddressId: z.string(),
  handlingInstructions: z.string().max(1000),
})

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
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const confirmForm = useForm<
    z.input<typeof confirmBookingSchema>,
    unknown,
    z.output<typeof confirmBookingSchema>
  >({
    resolver: zodResolver(confirmBookingSchema),
    defaultValues: {
      carrierId: carriers[0]?.id ?? "",
      carrierReference: "",
      estimatedArrivalAt: "",
    },
  })

  const rejectForm = useForm<
    z.input<typeof rejectBookingSchema>,
    unknown,
    z.output<typeof rejectBookingSchema>
  >({
    resolver: zodResolver(rejectBookingSchema),
    defaultValues: {
      reason: "",
    },
  })

  const detailsForm = useForm<
    z.input<typeof bookingDetailsFormSchema>,
    unknown,
    z.output<typeof bookingDetailsFormSchema>
  >({
    resolver: zodResolver(bookingDetailsFormSchema),
    defaultValues: {
      contactName: initialBooking.contactName ?? "",
      contactEmail: initialBooking.contactEmail ?? "",
      contactPhone: initialBooking.contactPhone ?? "",
      collectionAddressId: "",
      deliveryAddressId: "",
      handlingInstructions: initialBooking.handlingInstructions ?? "",
    },
  })

  const confirmKeyRef = useRef<string | null>(null)

  const isActionBusy =
    confirmForm.formState.isSubmitting ||
    rejectForm.formState.isSubmitting ||
    detailsForm.formState.isSubmitting

  async function handleSaveDetails(values: z.output<typeof bookingDetailsFormSchema>) {
    setError(null)
    setMessage(null)
    try {
      const updated = await webApiFetch<BookingView>(`/bookings/${booking.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...(values.contactName.trim() ? { contactName: values.contactName.trim() } : {}),
          ...(values.contactEmail.trim() ? { contactEmail: values.contactEmail.trim() } : {}),
          contactPhone: values.contactPhone.trim() || null,
          handlingInstructions: values.handlingInstructions.trim() || null,
          ...(values.collectionAddressId
            ? { collectionAddressId: values.collectionAddressId }
            : {}),
          ...(values.deliveryAddressId ? { deliveryAddressId: values.deliveryAddressId } : {}),
        }),
      })
      setBooking(updated)
      setMessage("Booking contact and address snapshots saved.")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to save booking details.")
    }
  }

  async function handleConfirmBooking(values: z.output<typeof confirmBookingSchema>) {
    setError(null)
    setMessage(null)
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
          carrierId: values.carrierId,
          carrierReference: values.carrierReference.trim(),
          estimatedArrivalAt: values.estimatedArrivalAt || null,
        }),
      })
      const refreshed = await webApiFetch<BookingView>(`/bookings/${booking.id}`)
      setBooking(refreshed)
      setMessage(`Carrier confirmation recorded. Shipment ${result.shipmentReference} created.`)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to confirm booking.")
    }
  }

  async function handleRejectBooking(values: z.output<typeof rejectBookingSchema>) {
    setError(null)
    setMessage(null)
    try {
      const updated = await webApiFetch<BookingView>(`/bookings/${booking.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: values.reason.trim() }),
      })
      setBooking(updated)
      setMessage("Booking marked as rejected by carrier.")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to reject booking.")
    }
  }

  const isActive = booking.status !== "rejected" && booking.status !== "cancelled"

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
                  {booking.reference}
                </span>
                <Badge
                  variant="outline"
                  className={`text-[11px] font-bold capitalize ${bookingBadgeClass(booking.status)}`}
                >
                  {booking.status.replaceAll("_", " ")}
                </Badge>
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
        </CardContent>
      </Card>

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
        <div className="flex flex-col gap-6">
          {canConfirmOrReject && booking.status === "awaiting_carrier_confirmation" ? (
            <div className="flex flex-col gap-6">
              <Card>
                <CardContent className="p-6">
                  <form
                    onSubmit={(event) => void confirmForm.handleSubmit(handleConfirmBooking)(event)}
                    className="flex flex-col gap-4"
                  >
                    <div>
                      <h3 className="text-base font-bold text-navy">Record carrier confirmation</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Confirming assigns a carrier reference and atomically creates one shipment.
                      </p>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormSelectField
                        id="confirm-carrier"
                        control={confirmForm.control}
                        name="carrierId"
                        label="Carrier partner"
                        required
                        labelClassName="text-xs font-bold text-navy"
                        options={carriers.map((carrier) => ({
                          value: carrier.id,
                          label: `${carrier.name} (${carrier.service})`,
                        }))}
                      />
                      <FormTextField
                        id="confirm-ref"
                        control={confirmForm.control}
                        name="carrierReference"
                        label="Carrier booking reference"
                        placeholder="MAEU-984512"
                        required
                        labelClassName="text-xs font-bold text-navy"
                      />
                    </div>

                    <FormTextField
                      id="confirm-eta"
                      control={confirmForm.control}
                      name="estimatedArrivalAt"
                      type="date"
                      label="Estimated arrival (optional)"
                      labelClassName="text-xs font-bold text-navy"
                    />

                    <div>
                      <Button
                        type="submit"
                        disabled={isActionBusy || carriers.length === 0}
                        className="min-h-11 gap-2 px-5 text-xs font-bold text-navy-deep"
                      >
                        <span>
                          {confirmForm.formState.isSubmitting
                            ? "Confirming booking..."
                            : "Confirm booking & create shipment"}
                        </span>
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>

              <Card className="border-red-200">
                <CardContent className="p-6">
                  <form
                    onSubmit={rejectForm.handleSubmit(handleRejectBooking)}
                    className="flex flex-col gap-4"
                  >
                    <h3 className="text-base font-bold text-red-900">Record carrier rejection</h3>
                    <FormTextareaField
                      id="reject-reason"
                      control={rejectForm.control}
                      name="reason"
                      rows={3}
                      label="Rejection reason"
                      required
                      placeholder="Vessel space unavailable on requested sailing."
                      labelClassName="text-xs font-bold text-navy"
                    />
                    <div>
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={isActionBusy}
                        className="min-h-10 border-red-300 bg-red-50 px-4 text-xs font-bold text-red-900 hover:bg-red-100"
                      >
                        Reject booking
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          ) : null}

          {canEditCustomerDetails && isActive ? (
            <Card>
              <CardContent className="p-6">
                <form
                  onSubmit={detailsForm.handleSubmit(handleSaveDetails)}
                  className="flex flex-col gap-4"
                >
                  <div>
                    <h3 className="text-base font-bold text-navy">
                      Collection & delivery snapshots
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Selected addresses are copied as immutable snapshots onto this booking.
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <FormTextField
                      id="bk-contact-name"
                      control={detailsForm.control}
                      name="contactName"
                      label="Contact name"
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                    />
                    <FormTextField
                      id="bk-contact-email"
                      control={detailsForm.control}
                      name="contactEmail"
                      type="email"
                      label="Contact email"
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                    />
                    <FormTextField
                      id="bk-contact-phone"
                      control={detailsForm.control}
                      name="contactPhone"
                      type="tel"
                      label="Contact phone"
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                    />
                  </div>

                  {addresses.length > 0 ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormSelectField
                        id="bk-collection-addr"
                        control={detailsForm.control}
                        name="collectionAddressId"
                        label="Apply saved collection address"
                        labelClassName="text-xs font-bold text-navy"
                        className="min-h-10"
                        options={[
                          { value: "", label: "Keep current snapshot" },
                          ...addresses.map((addr) => ({
                            value: addr.id,
                            label: `${addr.label} (${addr.city}, ${addr.country})`,
                          })),
                        ]}
                      />
                      <FormSelectField
                        id="bk-delivery-addr"
                        control={detailsForm.control}
                        name="deliveryAddressId"
                        label="Apply saved delivery address"
                        labelClassName="text-xs font-bold text-navy"
                        className="min-h-10"
                        options={[
                          { value: "", label: "Keep current snapshot" },
                          ...addresses.map((addr) => ({
                            value: addr.id,
                            label: `${addr.label} (${addr.city}, ${addr.country})`,
                          })),
                        ]}
                      />
                    </div>
                  ) : null}

                  <FormTextareaField
                    id="bk-instructions"
                    control={detailsForm.control}
                    name="handlingInstructions"
                    rows={2}
                    label="Handling instructions"
                    labelClassName="text-xs font-bold text-navy"
                  />

                  <div>
                    <Button
                      type="submit"
                      variant="navy"
                      disabled={isActionBusy}
                      className="min-h-10 px-4 text-xs font-bold"
                    >
                      Save booking details
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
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

const bookingAmendmentFormSchema = z
  .object({
    requestedPickupDate: z.string().trim().max(40).optional(),
    requestedDestination: z.string().trim().max(120).optional(),
    reason: z.string().trim().min(5, "Explain why this amendment is requested.").max(1000),
  })
  .refine((value) => Boolean(value.requestedPickupDate || value.requestedDestination), {
    message: "Provide a requested pickup date or destination.",
    path: ["requestedPickupDate"],
  })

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
  const [error, setError] = useState<string | null>(null)
  const keyRef = useRef<string | null>(null)

  const formSchema =
    type === "amendment" ? bookingAmendmentFormSchema : createBookingCancellationSchema

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<{
    requestedPickupDate?: string
    requestedDestination?: string
    reason: string
  }>({
    resolver: zodResolver(formSchema) as never,
    defaultValues: {
      requestedPickupDate: "",
      requestedDestination: booking.destination,
      reason: "",
    },
  })

  async function onSubmit(values: {
    requestedPickupDate?: string
    requestedDestination?: string
    reason: string
  }) {
    setError(null)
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
                requestedPickupDate: values.requestedPickupDate?.trim() || null,
                requestedDestination: values.requestedDestination?.trim() || null,
                reason: values.reason.trim(),
              }
            : { reason: values.reason.trim() },
        ),
      })
      router.push(`${base}/booking-requests`)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to submit request.")
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="p-6">
          <div className="text-xs font-bold tracking-wider text-orange-text uppercase">
            {booking.reference}
          </div>
          <h2 className="mt-1 text-xl font-bold text-navy">
            {type === "amendment" ? "Request booking amendment" : "Request booking cancellation"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {booking.origin} → {booking.destination} · Changes apply only after operations review.
          </p>
        </CardContent>
      </Card>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      <Card>
        <CardContent className="p-6">
          <form
            onSubmit={(event) => void handleSubmit(onSubmit)(event)}
            className="flex flex-col gap-4"
          >
            {type === "amendment" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormTextField
                  id="amend-date"
                  control={control}
                  name="requestedPickupDate"
                  type="date"
                  label="Requested pickup date"
                  labelClassName="text-xs font-bold text-navy"
                />
                <FormTextField
                  id="amend-dest"
                  control={control}
                  name="requestedDestination"
                  label="Requested destination"
                  labelClassName="text-xs font-bold text-navy"
                />
              </div>
            ) : null}

            <FormTextareaField
              id="change-reason"
              control={control}
              name="reason"
              rows={4}
              label={`Reason for ${type}`}
              required
              labelClassName="text-xs font-bold text-navy"
            />

            <div className="flex flex-wrap gap-3">
              <Button
                type="submit"
                disabled={isSubmitting}
                className="min-h-11 gap-2 px-5 text-xs font-bold text-navy-deep"
              >
                <span>{isSubmitting ? "Submitting request..." : `Submit ${type} request`}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
              <Link
                href={`${base}/bookings/${booking.id}`}
                className="inline-flex min-h-11 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
              >
                Cancel
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

function BookingChangeDecisionRow({
  item,
  onDecided,
  onError,
}: {
  readonly item: BookingChangeRequestView
  readonly onDecided: (updated: BookingChangeRequestView) => void
  readonly onError: (message: string | null) => void
}) {
  const router = useRouter()
  const {
    control,
    handleSubmit,
    formState: { isSubmitting, isValid },
  } = useForm<
    z.input<typeof decideBookingChangeSchema>,
    unknown,
    z.output<typeof decideBookingChangeSchema>
  >({
    resolver: zodResolver(decideBookingChangeSchema),
    mode: "onChange",
    defaultValues: {
      decision: "approved",
      decisionReason: "",
      carrierOutcome: "",
    },
  })

  async function onSubmit(values: z.output<typeof decideBookingChangeSchema>) {
    onError(null)
    try {
      const updated = await webApiFetch<BookingChangeRequestView>(
        `/booking-requests/${item.id}/decision`,
        {
          method: "POST",
          headers: { "Idempotency-Key": generateIdempotencyKey(`decide-${item.id}`) },
          body: JSON.stringify({
            decision: values.decision,
            decisionReason: values.decisionReason.trim(),
            carrierOutcome: values.carrierOutcome?.trim() || null,
          }),
        },
      )
      onDecided(updated)
      router.refresh()
    } catch (caught) {
      onError(caught instanceof WebApiError ? caught.message : "Unable to decide change request.")
    }
  }

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="grid items-start gap-3 border-t border-border pt-4 sm:grid-cols-5"
    >
      <FormSelectField
        control={control}
        name="decision"
        label={`Decision for ${item.reference}`}
        srOnlyLabel
        aria-label={`Decision for ${item.reference}`}
        className="min-h-10 text-xs"
        options={[
          { value: "approved", label: "Approve" },
          { value: "declined", label: "Decline" },
        ]}
      />
      <FormTextField
        control={control}
        name="decisionReason"
        label={`Decision reason for ${item.reference}`}
        srOnlyLabel
        aria-label={`Decision reason for ${item.reference}`}
        placeholder="Decision reason"
        containerClassName="sm:col-span-2"
        className="min-h-10 text-xs"
      />
      <FormTextField
        control={control}
        name="carrierOutcome"
        label={`Carrier outcome for ${item.reference}`}
        srOnlyLabel
        aria-label={`Carrier outcome for ${item.reference}`}
        placeholder="Carrier outcome (optional)"
        className="min-h-10 text-xs"
      />
      <Button
        type="submit"
        disabled={isSubmitting || !isValid}
        className="min-h-10 px-4 text-xs font-bold text-navy-deep"
      >
        {isSubmitting ? "Saving..." : "Record decision"}
      </Button>
    </form>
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
  const base = `/${portal}`
  const [requests, setRequests] = useState(initialRequests)
  const [error, setError] = useState<string | null>(null)

  return (
    <div className="flex flex-col gap-6">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {requests.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center">
            <Clock className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No booking change requests</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Amendment and cancellation requests submitted on active bookings appear here.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {requests.map((item) => (
            <Card key={item.id}>
              <CardContent className="flex flex-col gap-4 p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-orange-text uppercase">
                        {item.reference}
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-[11px] font-bold capitalize ${bookingBadgeClass(item.status)}`}
                      >
                        {item.status.replaceAll("_", " ")}
                      </Badge>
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
                  <BookingChangeDecisionRow
                    item={item}
                    onDecided={(updated) =>
                      setRequests((prev) => prev.map((r) => (r.id === item.id ? updated : r)))
                    }
                    onError={setError}
                  />
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
