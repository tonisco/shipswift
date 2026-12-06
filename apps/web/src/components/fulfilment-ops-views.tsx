"use client"

import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  MapPin,
  Pencil,
  Trash2,
  Truck,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type FormEvent, useRef, useState } from "react"

import { isShipmentDispatchReady, PICKUP_WINDOWS } from "@/contracts/fulfilment"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  AddressView,
  DeliveryCondition,
  DeliveryView,
  ExceptionItemView,
  ExceptionStatus,
  NotificationView,
  PickupStatus,
  PickupView,
  ShipmentView,
} from "@/server/modules/fulfilment/domain/fulfilment"

function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "Not set"
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return "Not set"
  return date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
}

function generateKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function PickupsDirectoryView({
  portal,
  initialPickups,
  shipments,
  addresses,
  defaultScheduledDate = "",
}: {
  readonly portal: "client" | "admin"
  readonly initialPickups: readonly PickupView[]
  readonly shipments: readonly ShipmentView[]
  readonly addresses: readonly AddressView[]
  readonly defaultScheduledDate?: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [pickups, setPickups] = useState(initialPickups)
  const [shipmentId, setShipmentId] = useState(shipments[0]?.id ?? "")
  const [scheduledDate, setScheduledDate] = useState(defaultScheduledDate)
  const [windowLabel, setWindowLabel] = useState<string>(PICKUP_WINDOWS[0])
  const [timezone, setTimezone] = useState("UTC")
  const [addressId, setAddressId] = useState(addresses[0]?.id ?? "")
  const [contactName, setContactName] = useState(addresses[0]?.contactName ?? "Site Manager")
  const [contactPhone, setContactPhone] = useState(addresses[0]?.phone ?? "")
  const [instructions, setInstructions] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleCreatePickup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const created = await webApiFetch<PickupView>("/pickups", {
        method: "POST",
        body: JSON.stringify({
          shipmentId,
          scheduledDate,
          windowLabel,
          timezone: timezone.trim() || "UTC",
          ...(addressId ? { addressId } : {}),
          contactName: contactName.trim(),
          contactPhone: contactPhone.trim() || null,
          instructions: instructions.trim() || null,
        }),
      })
      setPickups((prev) => [created, ...prev])
      setInstructions("")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to schedule pickup.")
    } finally {
      setSubmitting(false)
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

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
        <div className="space-y-4">
          {pickups.length === 0 ? (
            <div className="rounded-xl border border-border bg-white p-8 text-center">
              <Truck className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
              <h2 className="mt-3 text-base font-bold text-navy">No pickups scheduled</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Request or schedule a collection window for an active shipment.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border bg-white">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface text-muted-foreground">
                    <th className="px-4 py-3 font-bold">Pickup</th>
                    <th className="px-4 py-3 font-bold">Shipment</th>
                    <th className="px-4 py-3 font-bold">Cargo invoice</th>
                    <th className="px-4 py-3 font-bold">Window</th>
                    <th className="px-4 py-3 font-bold">Status</th>
                    <th className="px-4 py-3 text-right font-bold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pickups.map((pickup) => (
                    <tr key={pickup.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-navy">{pickup.reference}</td>
                      <td className="px-4 py-3 text-navy">{pickup.shipmentReference}</td>
                      <td className="px-4 py-3 text-muted-foreground capitalize">
                        {pickup.latestCargoInvoiceReference
                          ? `${pickup.latestCargoInvoiceReference} (${(pickup.latestCargoInvoiceStatus ?? "").replaceAll("_", " ")})`
                          : "Pending"}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {formatDateTime(pickup.scheduledDate)} · {pickup.windowLabel} (
                        {pickup.timezone})
                      </td>
                      <td className="px-4 py-3 font-semibold text-navy capitalize">
                        {pickup.status}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`${base}/pickups/${pickup.id}`}
                          className="font-bold text-navy hover:underline"
                        >
                          Open →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <form
          onSubmit={handleCreatePickup}
          className="h-fit space-y-4 rounded-xl border border-border bg-white p-6"
        >
          <h2 className="text-base font-bold text-navy">Schedule pickup</h2>
          {shipments.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Confirm a booking first to create an active shipment before requesting a pickup.
            </p>
          ) : (
            <>
              <div className="space-y-1">
                <label htmlFor="pu-shipment" className="text-xs font-bold text-navy">
                  Shipment
                </label>
                <select
                  id="pu-shipment"
                  value={shipmentId}
                  onChange={(e) => setShipmentId(e.target.value)}
                  className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
                >
                  {shipments.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.reference} ({s.origin} → {s.destination})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="pu-date" className="text-xs font-bold text-navy">
                    Collection date
                  </label>
                  <input
                    id="pu-date"
                    type="date"
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    required
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="pu-window" className="text-xs font-bold text-navy">
                    Loading window
                  </label>
                  <select
                    id="pu-window"
                    value={windowLabel}
                    onChange={(e) => setWindowLabel(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
                  >
                    {PICKUP_WINDOWS.map((win) => (
                      <option key={win} value={win}>
                        {win}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="pu-tz" className="text-xs font-bold text-navy">
                    Time zone
                  </label>
                  <input
                    id="pu-tz"
                    type="text"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="pu-contact" className="text-xs font-bold text-navy">
                    Site contact
                  </label>
                  <input
                    id="pu-contact"
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    required
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
              </div>
              {addresses.length > 0 ? (
                <div className="space-y-1">
                  <label htmlFor="pu-address" className="text-xs font-bold text-navy">
                    Saved collection address
                  </label>
                  <select
                    id="pu-address"
                    value={addressId}
                    onChange={(e) => setAddressId(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
                  >
                    <option value="">Use shipment collection snapshot</option>
                    {addresses.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} ({a.city})
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <input
                type="tel"
                aria-label="Contact phone"
                placeholder="Contact phone"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
              />
              <textarea
                rows={2}
                aria-label="Loading instructions"
                placeholder="Dock hours, pallet height, or gate instructions"
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                className="w-full rounded-md border border-border p-3 text-sm"
              />
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-10 items-center gap-2 rounded-md bg-orange px-4 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
              >
                <span>{submitting ? "Saving..." : "Request pickup window"}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  )
}

export function PickupDetailView({
  portal,
  initialPickup,
  canUpdateStatus,
}: {
  readonly portal: "client" | "admin"
  readonly initialPickup: PickupView
  readonly canUpdateStatus: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [pickup, setPickup] = useState(initialPickup)
  const [status, setStatus] = useState<PickupStatus>(pickup.status)
  const [scheduledDate, setScheduledDate] = useState(
    new Date(pickup.scheduledDate).toISOString().slice(0, 10),
  )
  const [windowLabel, setWindowLabel] = useState(pickup.windowLabel)
  const [timezone, setTimezone] = useState(pickup.timezone)
  const [contactName, setContactName] = useState(pickup.contactName)
  const [contactPhone, setContactPhone] = useState(pickup.contactPhone ?? "")
  const [instructions, setInstructions] = useState(pickup.instructions ?? "")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setSubmitting(true)
    try {
      const updated = await webApiFetch<PickupView>(`/pickups/${pickup.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...(scheduledDate
            ? { scheduledDate: new Date(`${scheduledDate}T00:00:00Z`).toISOString() }
            : {}),
          windowLabel,
          timezone: timezone.trim(),
          contactName: contactName.trim(),
          contactPhone: contactPhone.trim() || null,
          instructions: instructions.trim() || null,
          ...(canUpdateStatus ? { status } : {}),
        }),
      })
      setPickup(updated)
      setMessage("Pickup details updated.")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to update pickup.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-white p-6">
        <div>
          <span className="text-xs font-bold text-orange-text uppercase">{pickup.reference}</span>
          <h2 className="mt-1 text-2xl font-bold text-navy">
            Shipment {pickup.shipmentReference} · {pickup.status}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {formatDateTime(pickup.scheduledDate)} · {pickup.windowLabel} ({pickup.timezone})
            {pickup.latestCargoInvoiceReference
              ? ` · Cargo invoice ${pickup.latestCargoInvoiceReference} (${(pickup.latestCargoInvoiceStatus ?? "").replaceAll("_", " ")})`
              : ""}
          </p>
        </div>
        <Link
          href={`${base}/shipments/${pickup.shipmentId}`}
          className="inline-flex min-h-10 items-center rounded-md border border-border px-4 text-xs font-bold text-navy hover:bg-slate-50"
        >
          Open shipment
        </Link>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          {message}
        </div>
      ) : null}

      <form
        onSubmit={handleUpdate}
        className="space-y-4 rounded-xl border border-border bg-white p-6"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="pud-date" className="text-xs font-bold text-navy">
              Collection date
            </label>
            <input
              id="pud-date"
              type="date"
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
              required
              className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="pud-tz" className="text-xs font-bold text-navy">
              Time zone
            </label>
            <input
              id="pud-tz"
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              required
              className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="pud-contact-name" className="text-xs font-bold text-navy">
              Site contact name
            </label>
            <input
              id="pud-contact-name"
              type="text"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              required
              className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="pud-contact-phone" className="text-xs font-bold text-navy">
              Site contact phone
            </label>
            <input
              id="pud-contact-phone"
              type="tel"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="pud-window" className="text-xs font-bold text-navy">
              Loading window
            </label>
            <select
              id="pud-window"
              value={windowLabel}
              onChange={(e) => setWindowLabel(e.target.value)}
              className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
            >
              {PICKUP_WINDOWS.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
          {canUpdateStatus ? (
            <div className="space-y-1">
              <label htmlFor="pud-status" className="text-xs font-bold text-navy">
                Pickup execution status
              </label>
              <select
                id="pud-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as PickupStatus)}
                className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
              >
                <option value="requested">Requested</option>
                <option value="scheduled">Scheduled</option>
                <option value="collected">Collected</option>
                <option value="missed">Missed (opens exception)</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          ) : null}
        </div>
        <div className="space-y-1">
          <label htmlFor="pud-notes" className="text-xs font-bold text-navy">
            Collection instructions
          </label>
          <textarea
            id="pud-notes"
            rows={3}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="w-full rounded-md border border-border p-3 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-10 items-center rounded-md bg-orange px-4 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
        >
          Save pickup changes
        </button>
      </form>
    </div>
  )
}

export function ShipmentDeliveryView({
  portal,
  shipment,
  initialDelivery,
  canRecordDelivery,
  defaultDeliveredAt = "",
}: {
  readonly portal: "client" | "admin"
  readonly shipment: ShipmentView
  readonly initialDelivery: DeliveryView | null
  readonly canRecordDelivery: boolean
  readonly defaultDeliveredAt?: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const replacementInvoice = shipment.cargoInvoices.find((inv) => inv.replacesInvoiceId !== null)
  const isReplacementShipment = replacementInvoice !== undefined
  const acceptedIntake = isReplacementShipment
    ? replacementInvoice.status === "accepted_at_intake"
      ? replacementInvoice
      : undefined
    : shipment.cargoInvoices.find((inv) => inv.status === "accepted_at_intake")
  const awaitingReplacementIntake =
    !isShipmentDispatchReady({
      isReplacementShipment,
      hasAcceptedReplacementIntake: acceptedIntake !== undefined,
    }) &&
    shipment.status !== "cancelled" &&
    shipment.status !== "rejected_at_intake" &&
    shipment.status !== "delivered"
  const acceptedExpectedPackages =
    acceptedIntake?.intakeInspection?.observedCartons ?? acceptedIntake?.declaredCartonCount ?? null
  const [delivery, setDelivery] = useState(initialDelivery)
  const [receivedByName, setReceivedByName] = useState("")
  const [deliveredAt, setDeliveredAt] = useState(defaultDeliveredAt)
  const [timezone, setTimezone] = useState("UTC")
  const [condition, setCondition] = useState<DeliveryCondition>("received_in_good_condition")
  const [expectedPackages, setExpectedPackages] = useState(
    acceptedExpectedPackages !== null ? String(acceptedExpectedPackages) : "",
  )
  const [observedPackages, setObservedPackages] = useState("")
  const [evidenceNotes, setEvidenceNotes] = useState("")
  const [evidenceReference, setEvidenceReference] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const keyRef = useRef<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setSubmitting(true)
    if (!keyRef.current) {
      keyRef.current = generateKey("delivery")
    }
    try {
      const result = await webApiFetch<{ delivery: DeliveryView; shipmentStatus: string }>(
        `/shipments/${shipment.id}/delivery`,
        {
          method: "POST",
          headers: { "Idempotency-Key": keyRef.current },
          body: JSON.stringify({
            receivedByName: receivedByName.trim(),
            deliveredAt: new Date(deliveredAt).toISOString(),
            timezone: timezone.trim() || "UTC",
            condition,
            ...(acceptedExpectedPackages !== null
              ? {}
              : expectedPackages.trim()
                ? { expectedPackages: Number(expectedPackages) }
                : {}),
            observedPackages: Number(observedPackages),
            evidenceNotes: evidenceNotes.trim() || null,
            evidenceReference: evidenceReference.trim() || null,
          }),
        },
      )
      setDelivery(result.delivery)
      setMessage(
        result.delivery.outcome === "delivered"
          ? "Complete undamaged delivery recorded. Shipment marked Delivered."
          : "Delivery exception recorded. Shipment remains under review and exception queue item opened.",
      )
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to record delivery.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-white p-6">
        <div>
          <span className="text-xs font-bold text-orange-text uppercase">{shipment.reference}</span>
          <h2 className="mt-1 text-2xl font-bold text-navy">
            {shipment.origin} → {shipment.destination}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Shipment status: <strong>{shipment.status.replaceAll("_", " ")}</strong>
          </p>
        </div>
        <Link
          href={`${base}/shipments/${shipment.id}`}
          className="inline-flex min-h-10 items-center rounded-md border border-border px-4 text-xs font-bold text-navy hover:bg-slate-50"
        >
          Back to shipment
        </Link>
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

      {awaitingReplacementIntake && !delivery ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          Origin intake inspection required: inspect and accept the replacement cargo invoice on{" "}
          <Link href={`${base}/shipments/${shipment.id}`} className="font-bold underline">
            the shipment page
          </Link>{" "}
          before recording destination delivery.
        </div>
      ) : null}

      {delivery ? (
        <div className="rounded-xl border border-border bg-white p-6">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-navy">Recorded destination handoff</h3>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-bold capitalize ${
                delivery.outcome === "delivered"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-red-200 bg-red-50 text-red-900"
              }`}
            >
              {delivery.outcome.replaceAll("_", " ")}
            </span>
          </div>
          <dl className="mt-4 grid gap-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Received by</dt>
              <dd className="mt-1 font-bold text-navy">{delivery.receivedByName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Delivered timestamp</dt>
              <dd className="mt-1 font-bold text-navy">
                {formatDateTime(delivery.deliveredAt)} ({delivery.timezone})
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Package count</dt>
              <dd className="mt-1 font-bold text-navy">
                {delivery.observedPackages} observed of {delivery.expectedPackages} expected
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Condition</dt>
              <dd className="mt-1 font-bold text-navy capitalize">
                {delivery.condition.replaceAll("_", " ")}
              </dd>
            </div>
          </dl>
          {delivery.evidenceNotes ? (
            <p className="mt-4 rounded-lg border border-border bg-surface p-3 text-xs text-navy">
              <strong>Evidence notes:</strong> {delivery.evidenceNotes}
            </p>
          ) : null}
        </div>
      ) : canRecordDelivery ? (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-xl border border-border bg-white p-6"
        >
          <h3 className="text-base font-bold text-navy">Record destination handoff</h3>
          <p className="text-xs text-muted-foreground">
            Shortages or damage record a Delivery exception and withhold Delivered status.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <label htmlFor="del-name" className="text-xs font-bold text-navy">
                Received by
              </label>
              <input
                id="del-name"
                type="text"
                value={receivedByName}
                onChange={(e) => setReceivedByName(e.target.value)}
                required
                className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="del-at" className="text-xs font-bold text-navy">
                Delivered at
              </label>
              <input
                id="del-at"
                type="datetime-local"
                value={deliveredAt}
                onChange={(e) => setDeliveredAt(e.target.value)}
                required
                className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="del-tz" className="text-xs font-bold text-navy">
                Time zone
              </label>
              <input
                id="del-tz"
                type="text"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                required
                className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <label htmlFor="del-cond" className="text-xs font-bold text-navy">
                Cargo condition
              </label>
              <select
                id="del-cond"
                value={condition}
                onChange={(e) => setCondition(e.target.value as DeliveryCondition)}
                className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
              >
                <option value="received_in_good_condition">Received in good condition</option>
                <option value="packaging_issue_noted">Packaging issue noted</option>
                <option value="damage_reported">Damage reported</option>
                <option value="shortage_reported">Shortage reported</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="del-expected" className="text-xs font-bold text-navy">
                Expected packages
              </label>
              <input
                id="del-expected"
                type="number"
                min={1}
                value={expectedPackages}
                onChange={(e) => {
                  if (acceptedExpectedPackages === null) {
                    setExpectedPackages(e.target.value)
                  }
                }}
                readOnly={acceptedExpectedPackages !== null}
                required
                placeholder="From origin intake"
                className={`min-h-10 w-full rounded-md border border-border px-3 text-sm ${
                  acceptedExpectedPackages !== null ? "bg-slate-100 text-muted-foreground" : ""
                }`}
              />
              {acceptedExpectedPackages !== null ? (
                <p className="text-[11px] text-muted-foreground">
                  Locked to accepted origin intake ({acceptedExpectedPackages} cartons).
                </p>
              ) : null}
            </div>
            <div className="space-y-1">
              <label htmlFor="del-observed" className="text-xs font-bold text-navy">
                Observed packages
              </label>
              <input
                id="del-observed"
                type="number"
                min={0}
                value={observedPackages}
                onChange={(e) => setObservedPackages(e.target.value)}
                required
                placeholder="Enter observed count"
                className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
              />
            </div>
          </div>

          <input
            type="text"
            aria-label="Evidence reference"
            placeholder="POD / receipt reference (optional)"
            value={evidenceReference}
            onChange={(e) => setEvidenceReference(e.target.value)}
            className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
          />
          <textarea
            rows={2}
            aria-label="Handoff notes"
            placeholder="Receiver acknowledgment, condition notes, or discrepancy details"
            value={evidenceNotes}
            onChange={(e) => setEvidenceNotes(e.target.value)}
            className="w-full rounded-md border border-border p-3 text-sm"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
          >
            <span>{submitting ? "Recording handoff..." : "Record delivery handoff"}</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </form>
      ) : (
        <div className="rounded-xl border border-border bg-white p-8 text-center text-xs text-muted-foreground">
          Delivery handoff evidence has not been recorded yet.
        </div>
      )}
    </div>
  )
}

export function AddressesManagerView({
  initialAddresses,
}: {
  readonly initialAddresses: readonly AddressView[]
}) {
  const router = useRouter()
  const [addresses, setAddresses] = useState(initialAddresses)
  const [label, setLabel] = useState("")
  const [companyName, setCompanyName] = useState("")
  const [contactName, setContactName] = useState("")
  const [streetLine1, setStreetLine1] = useState("")
  const [city, setCity] = useState("")
  const [country, setCountry] = useState("")
  const [phone, setPhone] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editLabel, setEditLabel] = useState("")
  const [editCompanyName, setEditCompanyName] = useState("")
  const [editContactName, setEditContactName] = useState("")
  const [editStreetLine1, setEditStreetLine1] = useState("")
  const [editCity, setEditCity] = useState("")
  const [editCountry, setEditCountry] = useState("")
  const [editPhone, setEditPhone] = useState("")

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const created = await webApiFetch<AddressView>("/addresses", {
        method: "POST",
        body: JSON.stringify({
          label: label.trim(),
          companyName: companyName.trim(),
          contactName: contactName.trim(),
          streetLine1: streetLine1.trim(),
          city: city.trim(),
          country: country.trim(),
          phone: phone.trim() || null,
        }),
      })
      setAddresses((prev) => [created, ...prev])
      setLabel("")
      setStreetLine1("")
      setCity("")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to save address.")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete(addressId: string) {
    setError(null)
    try {
      await webApiFetch(`/addresses/${addressId}`, { method: "DELETE" })
      setAddresses((prev) => prev.filter((a) => a.id !== addressId))
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to remove address.")
    }
  }

  function startEditing(addr: AddressView) {
    setEditingId(addr.id)
    setEditLabel(addr.label)
    setEditCompanyName(addr.companyName)
    setEditContactName(addr.contactName)
    setEditStreetLine1(addr.streetLine1)
    setEditCity(addr.city)
    setEditCountry(addr.country)
    setEditPhone(addr.phone ?? "")
  }

  async function handleSaveEdit(addressId: string) {
    setError(null)
    setSubmitting(true)
    try {
      const updated = await webApiFetch<AddressView>(`/addresses/${addressId}`, {
        method: "PATCH",
        body: JSON.stringify({
          label: editLabel.trim(),
          companyName: editCompanyName.trim(),
          contactName: editContactName.trim(),
          streetLine1: editStreetLine1.trim(),
          city: editCity.trim(),
          country: editCountry.trim(),
          phone: editPhone.trim() || null,
        }),
      })
      setAddresses((prev) => prev.map((a) => (a.id === addressId ? updated : a)))
      setEditingId(null)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to update address.")
    } finally {
      setSubmitting(false)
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

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
        <div className="space-y-3">
          {addresses.length === 0 ? (
            <div className="rounded-xl border border-border bg-white p-8 text-center">
              <MapPin className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
              <h2 className="mt-3 text-base font-bold text-navy">No saved addresses yet</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Save collection and receiving locations. Existing booking snapshots remain intact if
                an address is updated or removed.
              </p>
            </div>
          ) : (
            addresses.map((addr) => (
              <div
                key={addr.id}
                className="space-y-3 rounded-xl border border-border bg-white p-5 text-xs"
              >
                {editingId === addr.id ? (
                  <div className="space-y-2.5">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        aria-label="Edit label"
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        className="min-h-9 rounded-md border border-border px-2.5 text-xs"
                      />
                      <input
                        type="text"
                        aria-label="Edit company"
                        value={editCompanyName}
                        onChange={(e) => setEditCompanyName(e.target.value)}
                        className="min-h-9 rounded-md border border-border px-2.5 text-xs"
                      />
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        aria-label="Edit contact"
                        value={editContactName}
                        onChange={(e) => setEditContactName(e.target.value)}
                        className="min-h-9 rounded-md border border-border px-2.5 text-xs"
                      />
                      <input
                        type="tel"
                        aria-label="Edit phone"
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        placeholder="Phone"
                        className="min-h-9 rounded-md border border-border px-2.5 text-xs"
                      />
                    </div>
                    <input
                      type="text"
                      aria-label="Edit street address"
                      value={editStreetLine1}
                      onChange={(e) => setEditStreetLine1(e.target.value)}
                      className="min-h-9 w-full rounded-md border border-border px-2.5 text-xs"
                    />
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        aria-label="Edit city"
                        value={editCity}
                        onChange={(e) => setEditCity(e.target.value)}
                        className="min-h-9 rounded-md border border-border px-2.5 text-xs"
                      />
                      <input
                        type="text"
                        aria-label="Edit country"
                        value={editCountry}
                        onChange={(e) => setEditCountry(e.target.value)}
                        className="min-h-9 rounded-md border border-border px-2.5 text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleSaveEdit(addr.id)}
                        className="inline-flex min-h-9 items-center rounded-md bg-orange px-3 font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="inline-flex min-h-9 items-center rounded-md border border-border px-3 font-bold text-navy"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold text-navy">{addr.label}</div>
                      <div className="mt-0.5 text-muted-foreground">
                        {addr.companyName} · Contact: {addr.contactName}
                        {addr.phone ? ` (${addr.phone})` : ""}
                      </div>
                      <div className="mt-1 text-navy">
                        {addr.streetLine1}, {addr.city}, {addr.country}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => startEditing(addr)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border px-3 font-bold text-navy hover:bg-slate-50"
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(addr.id)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-3 font-bold text-red-900 hover:bg-red-100"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <form
          onSubmit={handleCreate}
          className="h-fit space-y-3 rounded-xl border border-border bg-white p-6"
        >
          <h2 className="text-base font-bold text-navy">Add saved location</h2>
          <input
            type="text"
            aria-label="Location label"
            placeholder="Location label (e.g. Lagos Warehouse)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            required
            className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
          />
          <input
            type="text"
            aria-label="Company name"
            placeholder="Company name"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            required
            className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
          />
          <input
            type="text"
            aria-label="Site contact name"
            placeholder="Site contact name"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            required
            className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
          />
          <input
            type="text"
            aria-label="Street address"
            placeholder="Street address"
            value={streetLine1}
            onChange={(e) => setStreetLine1(e.target.value)}
            required
            className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              aria-label="City"
              placeholder="City"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              required
              className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
            />
            <input
              type="text"
              aria-label="Country"
              placeholder="Country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              required
              className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
            />
          </div>
          <input
            type="tel"
            aria-label="Contact phone"
            placeholder="Phone (optional)"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-10 w-full items-center justify-center rounded-md bg-orange px-4 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
          >
            Save location
          </button>
        </form>
      </div>
    </div>
  )
}

export function NotificationsInboxView({
  portal,
  initialNotifications,
  initialUnreadCount,
}: {
  readonly portal: "client" | "admin"
  readonly initialNotifications: readonly NotificationView[]
  readonly initialUnreadCount: number
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [items, setItems] = useState(initialNotifications)
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount)
  const [error, setError] = useState<string | null>(null)

  async function markIdsRead(notificationIds: readonly string[]) {
    setError(null)
    try {
      const result = await webApiFetch<{ readonly updatedCount: number }>("/notifications/read", {
        method: "POST",
        body: JSON.stringify({ notificationIds }),
      })
      const now = new Date()
      setItems((prev) =>
        prev.map((item) =>
          notificationIds.includes(item.id) && !item.readAt ? { ...item, readAt: now } : item,
        ),
      )
      setUnreadCount((prev) => Math.max(0, prev - result.updatedCount))
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to update notifications.")
    }
  }

  async function markAllRead() {
    setError(null)
    try {
      const before = new Date().toISOString()
      const result = await webApiFetch<{ readonly updatedCount: number }>("/notifications/read", {
        method: "POST",
        body: JSON.stringify({ before }),
      })
      const now = new Date()
      setItems((prev) => prev.map((item) => (item.readAt ? item : { ...item, readAt: now })))
      setUnreadCount((prev) => Math.max(0, prev - result.updatedCount))
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to mark all as read.")
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-navy">
          <Bell className="size-4 text-orange-text" aria-hidden="true" />
          <span>{unreadCount} unread notifications</span>
        </div>
        {unreadCount > 0 ? (
          <button
            type="button"
            onClick={() => void markAllRead()}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-navy px-4 text-xs font-bold text-white hover:bg-navy-deep"
          >
            <Check className="size-3.5" aria-hidden="true" />
            <span>Mark all as read</span>
          </button>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="rounded-xl border border-border bg-white p-8 text-center text-xs text-muted-foreground">
          You are caught up. Notifications from booking confirmations, milestones, and deliveries
          appear here.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.id}
              className={`flex flex-wrap items-start justify-between gap-4 rounded-xl border p-5 text-xs ${
                item.readAt ? "border-border bg-white" : "border-orange/40 bg-amber-50/40"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-navy">{item.title}</span>
                  {item.reference ? (
                    <span className="text-[11px] font-bold text-orange-text uppercase">
                      {item.reference}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-muted-foreground">{item.body}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {formatDateTime(item.createdAt)}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {item.resourceType === "shipment" && item.resourceId ? (
                  <Link
                    href={`${base}/shipments/${item.resourceId}`}
                    className="font-bold text-navy hover:underline"
                  >
                    Open shipment
                  </Link>
                ) : null}
                {item.resourceType === "booking" && item.resourceId ? (
                  <Link
                    href={`${base}/bookings/${item.resourceId}`}
                    className="font-bold text-navy hover:underline"
                  >
                    Open booking
                  </Link>
                ) : null}
                {!item.readAt ? (
                  <button
                    type="button"
                    onClick={() => void markIdsRead([item.id])}
                    className="rounded-md border border-border bg-white px-3 py-1.5 font-bold text-navy hover:bg-slate-50"
                  >
                    Mark read
                  </button>
                ) : (
                  <span className="text-muted-foreground">Read</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function AdminExceptionsQueueView({
  initialExceptions,
  currentUserId,
}: {
  readonly initialExceptions: readonly ExceptionItemView[]
  readonly currentUserId: string
}) {
  const router = useRouter()
  const [items, setItems] = useState(initialExceptions)
  const [notesMap, setNotesMap] = useState<
    Record<string, { nextAction: string; lastCustomerUpdate: string }>
  >({})
  const [error, setError] = useState<string | null>(null)
  const [updatingId, setUpdatingId] = useState<string | null>(null)

  async function updateException(
    exceptionId: string,
    patch: {
      status?: ExceptionStatus
      ownerStaffId?: string
      nextAction?: string
      lastCustomerUpdate?: string
    },
  ) {
    setError(null)
    setUpdatingId(exceptionId)
    try {
      const updated = await webApiFetch<ExceptionItemView>(`/exceptions/${exceptionId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      })
      setItems((prev) => prev.map((item) => (item.id === exceptionId ? updated : item)))
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to update exception item.")
    } finally {
      setUpdatingId(null)
    }
  }

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-white p-6 text-xs text-muted-foreground">
        No active or historical exception queue items for assigned companies.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {items.map((item) => {
        const draft = notesMap[item.id] ?? {
          nextAction: item.nextAction ?? "",
          lastCustomerUpdate: item.lastCustomerUpdate ?? "",
        }
        return (
          <div
            key={item.id}
            className="space-y-3 rounded-xl border border-border bg-white p-5 text-xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-orange-text uppercase">
                    {item.exceptionType.replaceAll("_", " ")}
                  </span>
                  <span className="rounded-full border border-border bg-surface px-2 py-0.5 font-bold text-navy capitalize">
                    {item.status.replaceAll("_", " ")}
                  </span>
                  {item.ownerStaffName ? (
                    <span className="text-muted-foreground">Owner: {item.ownerStaffName}</span>
                  ) : null}
                </div>
                <p className="mt-1 font-semibold text-navy">{item.reason}</p>
                <p className="mt-0.5 text-muted-foreground">
                  {item.companyName ?? "Customer"}
                  {item.shipmentReference ? ` · Shipment ${item.shipmentReference}` : ""}
                  {item.bookingReference ? ` · Booking ${item.bookingReference}` : ""}
                </p>
              </div>
              {item.status !== "resolved" ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={updatingId === item.id}
                    onClick={() =>
                      void updateException(item.id, {
                        status: "in_progress",
                        ownerStaffId: currentUserId,
                      })
                    }
                    className="rounded-md border border-border bg-white px-3 py-1.5 font-bold text-navy hover:bg-slate-50"
                  >
                    Take over
                  </button>
                  <button
                    type="button"
                    disabled={updatingId === item.id}
                    onClick={() => void updateException(item.id, { status: "resolved" })}
                    className="rounded-md bg-navy px-3 py-1.5 font-bold text-white hover:bg-navy-deep"
                  >
                    Resolve
                  </button>
                </div>
              ) : null}
            </div>

            {item.status !== "resolved" ? (
              <div className="grid gap-2 border-t border-border pt-3 sm:grid-cols-3">
                <input
                  type="text"
                  aria-label={`Next action for ${item.id}`}
                  placeholder="Next operational action"
                  value={draft.nextAction}
                  onChange={(e) =>
                    setNotesMap((prev) => ({
                      ...prev,
                      [item.id]: { ...draft, nextAction: e.target.value },
                    }))
                  }
                  className="min-h-9 rounded-md border border-border px-3"
                />
                <input
                  type="text"
                  aria-label={`Last customer update for ${item.id}`}
                  placeholder="Last customer communication"
                  value={draft.lastCustomerUpdate}
                  onChange={(e) =>
                    setNotesMap((prev) => ({
                      ...prev,
                      [item.id]: { ...draft, lastCustomerUpdate: e.target.value },
                    }))
                  }
                  className="min-h-9 rounded-md border border-border px-3"
                />
                <button
                  type="button"
                  disabled={updatingId === item.id}
                  onClick={() =>
                    void updateException(item.id, {
                      nextAction: draft.nextAction,
                      lastCustomerUpdate: draft.lastCustomerUpdate,
                    })
                  }
                  className="min-h-9 rounded-md bg-orange px-3 font-bold text-navy-deep hover:bg-orange-hover"
                >
                  Save handoff notes
                </button>
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
