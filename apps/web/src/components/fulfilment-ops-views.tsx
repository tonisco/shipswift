"use client"

import { zodResolver } from "@hookform/resolvers/zod"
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
import { useRef, useState } from "react"
import { useForm } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { FormSelectField, FormTextareaField, FormTextField } from "@/components/ui/form-field"
import {
  createPickupSchema,
  DELIVERY_CONDITIONS,
  isShipmentDispatchReady,
  PICKUP_STATUSES,
  PICKUP_WINDOWS,
} from "@/contracts/fulfilment"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  AddressView,
  DeliveryView,
  ExceptionItemView,
  ExceptionStatus,
  NotificationView,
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
  const [error, setError] = useState<string | null>(null)

  const {
    control,
    handleSubmit,
    setValue,
    formState: { isSubmitting },
  } = useForm<z.input<typeof createPickupSchema>, unknown, z.output<typeof createPickupSchema>>({
    resolver: zodResolver(createPickupSchema),
    defaultValues: {
      shipmentId: shipments[0]?.id ?? "",
      scheduledDate: defaultScheduledDate,
      windowLabel: PICKUP_WINDOWS[0],
      timezone: "UTC",
      addressId: addresses[0]?.id || undefined,
      contactName: addresses[0]?.contactName ?? "Site Manager",
      contactPhone: addresses[0]?.phone ?? "",
      instructions: "",
    },
  })

  async function onCreatePickup(values: z.output<typeof createPickupSchema>) {
    setError(null)
    try {
      const created = await webApiFetch<PickupView>("/pickups", {
        method: "POST",
        body: JSON.stringify({
          shipmentId: values.shipmentId,
          scheduledDate: values.scheduledDate,
          windowLabel: values.windowLabel,
          timezone: values.timezone.trim() || "UTC",
          ...(values.addressId ? { addressId: values.addressId } : {}),
          contactName: values.contactName.trim(),
          contactPhone: values.contactPhone?.trim() || null,
          instructions: values.instructions?.trim() || null,
        }),
      })
      setPickups((prev) => [created, ...prev])
      setValue("instructions", "")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to schedule pickup.")
    }
  }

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

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
        <div className="flex flex-col gap-4">
          {pickups.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center">
                <Truck className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
                <h2 className="mt-3 text-base font-bold text-navy">No pickups scheduled</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Request or schedule a collection window for an active shipment.
                </p>
              </CardContent>
            </Card>
          ) : (
            <Card className="overflow-x-auto">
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
            </Card>
          )}
        </div>

        <Card className="h-fit">
          <CardContent className="p-6">
            <form onSubmit={handleSubmit(onCreatePickup)} className="flex flex-col gap-4">
              <h2 className="text-base font-bold text-navy">Schedule pickup</h2>
              {shipments.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Confirm a booking first to create an active shipment before requesting a pickup.
                </p>
              ) : (
                <>
                  <FormSelectField
                    id="pu-shipment"
                    control={control}
                    name="shipmentId"
                    label="Shipment"
                    labelClassName="text-xs font-bold text-navy"
                    className="min-h-10"
                    options={shipments.map((s) => ({
                      value: s.id,
                      label: `${s.reference} (${s.origin} → ${s.destination})`,
                    }))}
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormTextField
                      id="pu-date"
                      control={control}
                      name="scheduledDate"
                      type="date"
                      label="Collection date"
                      required
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                    />
                    <FormSelectField
                      id="pu-window"
                      control={control}
                      name="windowLabel"
                      label="Loading window"
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                      options={PICKUP_WINDOWS.map((win) => ({ value: win, label: win }))}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormTextField
                      id="pu-tz"
                      control={control}
                      name="timezone"
                      label="Time zone"
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                    />
                    <FormTextField
                      id="pu-contact"
                      control={control}
                      name="contactName"
                      label="Site contact"
                      required
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                    />
                  </div>
                  {addresses.length > 0 ? (
                    <FormSelectField
                      id="pu-address"
                      control={control}
                      name="addressId"
                      label="Saved collection address"
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                      options={[
                        { value: "", label: "Use shipment collection snapshot" },
                        ...addresses.map((a) => ({
                          value: a.id,
                          label: `${a.label} (${a.city})`,
                        })),
                      ]}
                    />
                  ) : null}
                  <FormTextField
                    control={control}
                    name="contactPhone"
                    type="tel"
                    label="Contact phone"
                    srOnlyLabel
                    aria-label="Contact phone"
                    placeholder="Contact phone"
                    className="min-h-10"
                  />
                  <FormTextareaField
                    control={control}
                    name="instructions"
                    rows={2}
                    label="Loading instructions"
                    srOnlyLabel
                    aria-label="Loading instructions"
                    placeholder="Dock hours, pallet height, or gate instructions"
                  />
                  <div>
                    <Button
                      type="submit"
                      disabled={isSubmitting}
                      className="min-h-10 gap-2 px-4 text-xs font-bold text-navy-deep"
                    >
                      <span>{isSubmitting ? "Saving..." : "Request pickup window"}</span>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </>
              )}
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

const pickupDetailFormSchema = z.object({
  scheduledDate: z.string().trim().min(8, "Select a pickup date."),
  windowLabel: z.string().trim().min(3, "Select a loading window.").max(60),
  timezone: z.string().trim().min(2, "Enter a time zone.").max(80),
  contactName: z.string().trim().min(2, "Enter site contact name.").max(120),
  contactPhone: z.string().max(40).optional(),
  instructions: z.string().max(1000).optional(),
  status: z.enum(PICKUP_STATUSES),
})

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
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof pickupDetailFormSchema>,
    unknown,
    z.output<typeof pickupDetailFormSchema>
  >({
    resolver: zodResolver(pickupDetailFormSchema),
    defaultValues: {
      scheduledDate: new Date(initialPickup.scheduledDate).toISOString().slice(0, 10),
      windowLabel: initialPickup.windowLabel,
      timezone: initialPickup.timezone,
      contactName: initialPickup.contactName,
      contactPhone: initialPickup.contactPhone ?? "",
      instructions: initialPickup.instructions ?? "",
      status: initialPickup.status,
    },
  })

  async function onUpdate(values: z.output<typeof pickupDetailFormSchema>) {
    setError(null)
    setMessage(null)
    try {
      const updated = await webApiFetch<PickupView>(`/pickups/${pickup.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...(values.scheduledDate
            ? { scheduledDate: new Date(`${values.scheduledDate}T00:00:00Z`).toISOString() }
            : {}),
          windowLabel: values.windowLabel,
          timezone: values.timezone.trim(),
          contactName: values.contactName.trim(),
          contactPhone: values.contactPhone?.trim() || null,
          instructions: values.instructions?.trim() || null,
          ...(canUpdateStatus ? { status: values.status } : {}),
        }),
      })
      setPickup(updated)
      setMessage("Pickup details updated.")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to update pickup.")
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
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
      {message ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          {message}
        </div>
      ) : null}

      <Card>
        <CardContent className="p-6">
          <form onSubmit={handleSubmit(onUpdate)} className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormTextField
                id="pud-date"
                control={control}
                name="scheduledDate"
                type="date"
                label="Collection date"
                required
                labelClassName="text-xs font-bold text-navy"
                className="min-h-10"
              />
              <FormTextField
                id="pud-tz"
                control={control}
                name="timezone"
                label="Time zone"
                required
                labelClassName="text-xs font-bold text-navy"
                className="min-h-10"
              />
              <FormTextField
                id="pud-contact-name"
                control={control}
                name="contactName"
                label="Site contact name"
                required
                labelClassName="text-xs font-bold text-navy"
                className="min-h-10"
              />
              <FormTextField
                id="pud-contact-phone"
                control={control}
                name="contactPhone"
                type="tel"
                label="Site contact phone"
                labelClassName="text-xs font-bold text-navy"
                className="min-h-10"
              />
              <FormSelectField
                id="pud-window"
                control={control}
                name="windowLabel"
                label="Loading window"
                labelClassName="text-xs font-bold text-navy"
                className="min-h-10"
                options={PICKUP_WINDOWS.map((w) => ({ value: w, label: w }))}
              />
              {canUpdateStatus ? (
                <FormSelectField
                  id="pud-status"
                  control={control}
                  name="status"
                  label="Pickup execution status"
                  labelClassName="text-xs font-bold text-navy"
                  className="min-h-10"
                  options={[
                    { value: "requested", label: "Requested" },
                    { value: "scheduled", label: "Scheduled" },
                    { value: "collected", label: "Collected" },
                    { value: "missed", label: "Missed (opens exception)" },
                    { value: "cancelled", label: "Cancelled" },
                  ]}
                />
              ) : null}
            </div>
            <FormTextareaField
              id="pud-notes"
              control={control}
              name="instructions"
              rows={3}
              label="Collection instructions"
              labelClassName="text-xs font-bold text-navy"
            />
            <div>
              <Button
                type="submit"
                disabled={isSubmitting}
                className="min-h-10 px-4 text-xs font-bold text-navy-deep"
              >
                Save pickup changes
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

const deliveryFormSchema = z.object({
  receivedByName: z.string().trim().min(2, "Enter the receiver name.").max(120),
  deliveredAt: z.string().trim().min(8, "Enter the delivery timestamp."),
  timezone: z.string().trim().min(2, "Enter the time zone.").max(80),
  condition: z.enum(DELIVERY_CONDITIONS),
  expectedPackages: z.number().int().min(1).max(100000).optional(),
  observedPackages: z.number().int().min(0).max(100000),
  evidenceReference: z.string().max(300).optional(),
  evidenceNotes: z.string().max(1000).optional(),
})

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
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const keyRef = useRef<string | null>(null)

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<z.input<typeof deliveryFormSchema>, unknown, z.output<typeof deliveryFormSchema>>({
    resolver: zodResolver(deliveryFormSchema),
    defaultValues: {
      receivedByName: "",
      deliveredAt: defaultDeliveredAt,
      timezone: "UTC",
      condition: "received_in_good_condition",
      expectedPackages: acceptedExpectedPackages ?? undefined,
      observedPackages: undefined,
      evidenceReference: "",
      evidenceNotes: "",
    },
  })

  async function onSubmit(values: z.output<typeof deliveryFormSchema>) {
    setError(null)
    setMessage(null)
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
            receivedByName: values.receivedByName.trim(),
            deliveredAt: new Date(values.deliveredAt).toISOString(),
            timezone: values.timezone.trim() || "UTC",
            condition: values.condition,
            ...(acceptedExpectedPackages !== null
              ? {}
              : values.expectedPackages !== undefined
                ? { expectedPackages: values.expectedPackages }
                : {}),
            observedPackages: values.observedPackages,
            evidenceNotes: values.evidenceNotes?.trim() || null,
            evidenceReference: values.evidenceReference?.trim() || null,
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
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <span className="text-xs font-bold text-orange-text uppercase">
              {shipment.reference}
            </span>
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
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-navy">Recorded destination handoff</h3>
              <Badge
                variant="outline"
                className={`text-xs font-bold capitalize ${
                  delivery.outcome === "delivered"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-red-200 bg-red-50 text-red-900"
                }`}
              >
                {delivery.outcome.replaceAll("_", " ")}
              </Badge>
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
          </CardContent>
        </Card>
      ) : canRecordDelivery ? (
        <Card>
          <CardContent className="p-6">
            <form
              onSubmit={(event) => void handleSubmit(onSubmit)(event)}
              className="flex flex-col gap-4"
            >
              <h3 className="text-base font-bold text-navy">Record destination handoff</h3>
              <p className="text-xs text-muted-foreground">
                Shortages or damage record a Delivery exception and withhold Delivered status.
              </p>
              <div className="grid gap-4 sm:grid-cols-3">
                <FormTextField
                  id="del-name"
                  control={control}
                  name="receivedByName"
                  label="Received by"
                  required
                  labelClassName="text-xs font-bold text-navy"
                  className="min-h-10"
                />
                <FormTextField
                  id="del-at"
                  control={control}
                  name="deliveredAt"
                  type="datetime-local"
                  label="Delivered at"
                  required
                  labelClassName="text-xs font-bold text-navy"
                  className="min-h-10"
                />
                <FormTextField
                  id="del-tz"
                  control={control}
                  name="timezone"
                  label="Time zone"
                  required
                  labelClassName="text-xs font-bold text-navy"
                  className="min-h-10"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <FormSelectField
                  id="del-cond"
                  control={control}
                  name="condition"
                  label="Cargo condition"
                  labelClassName="text-xs font-bold text-navy"
                  className="min-h-10"
                  options={[
                    { value: "received_in_good_condition", label: "Received in good condition" },
                    { value: "packaging_issue_noted", label: "Packaging issue noted" },
                    { value: "damage_reported", label: "Damage reported" },
                    { value: "shortage_reported", label: "Shortage reported" },
                  ]}
                />
                <FormTextField
                  id="del-expected"
                  control={control}
                  name="expectedPackages"
                  type="number"
                  min={1}
                  label="Expected packages"
                  readOnly={acceptedExpectedPackages !== null}
                  required
                  placeholder="From origin intake"
                  labelClassName="text-xs font-bold text-navy"
                  className={
                    acceptedExpectedPackages !== null
                      ? "min-h-10 bg-slate-100 text-muted-foreground"
                      : "min-h-10"
                  }
                  description={
                    acceptedExpectedPackages !== null
                      ? `Locked to accepted origin intake (${acceptedExpectedPackages} cartons).`
                      : undefined
                  }
                />
                <FormTextField
                  id="del-observed"
                  control={control}
                  name="observedPackages"
                  type="number"
                  min={0}
                  label="Observed packages"
                  required
                  placeholder="Enter observed count"
                  labelClassName="text-xs font-bold text-navy"
                  className="min-h-10"
                />
              </div>

              <FormTextField
                control={control}
                name="evidenceReference"
                label="Evidence reference"
                srOnlyLabel
                aria-label="Evidence reference"
                placeholder="POD / receipt reference (optional)"
                className="min-h-10"
              />
              <FormTextareaField
                control={control}
                name="evidenceNotes"
                rows={2}
                label="Handoff notes"
                srOnlyLabel
                aria-label="Handoff notes"
                placeholder="Receiver acknowledgment, condition notes, or discrepancy details"
              />
              <div>
                <Button
                  type="submit"
                  disabled={isSubmitting}
                  className="min-h-11 gap-2 px-5 text-xs font-bold text-navy-deep"
                >
                  <span>{isSubmitting ? "Recording handoff..." : "Record delivery handoff"}</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-8 text-center text-xs text-muted-foreground">
            Delivery handoff evidence has not been recorded yet.
          </CardContent>
        </Card>
      )}
    </div>
  )
}

const addressFormSchema = z.object({
  label: z.string().trim().min(1, "Enter a location label.").max(120),
  companyName: z.string().trim().min(1, "Enter company name.").max(150),
  contactName: z.string().trim().min(1, "Enter site contact name.").max(120),
  streetLine1: z.string().trim().min(2, "Enter street address.").max(200),
  city: z.string().trim().min(1, "Enter city.").max(100),
  country: z.string().trim().min(2, "Enter country.").max(100),
  phone: z.string().max(40).optional(),
})

function AddressEditForm({
  addr,
  onSave,
  onCancel,
  disabled,
}: {
  readonly addr: AddressView
  readonly onSave: (values: z.output<typeof addressFormSchema>) => Promise<void>
  readonly onCancel: () => void
  readonly disabled: boolean
}) {
  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<z.input<typeof addressFormSchema>, unknown, z.output<typeof addressFormSchema>>({
    resolver: zodResolver(addressFormSchema),
    defaultValues: {
      label: addr.label,
      companyName: addr.companyName,
      contactName: addr.contactName,
      streetLine1: addr.streetLine1,
      city: addr.city,
      country: addr.country,
      phone: addr.phone ?? "",
    },
  })

  return (
    <form onSubmit={handleSubmit(onSave)} className="flex flex-col gap-2.5">
      <div className="grid gap-2 sm:grid-cols-2">
        <FormTextField
          control={control}
          name="label"
          label="Edit label"
          srOnlyLabel
          aria-label="Edit label"
          className="min-h-9 px-2.5 text-xs"
        />
        <FormTextField
          control={control}
          name="companyName"
          label="Edit company"
          srOnlyLabel
          aria-label="Edit company"
          className="min-h-9 px-2.5 text-xs"
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <FormTextField
          control={control}
          name="contactName"
          label="Edit contact"
          srOnlyLabel
          aria-label="Edit contact"
          className="min-h-9 px-2.5 text-xs"
        />
        <FormTextField
          control={control}
          name="phone"
          type="tel"
          label="Edit phone"
          srOnlyLabel
          aria-label="Edit phone"
          placeholder="Phone"
          className="min-h-9 px-2.5 text-xs"
        />
      </div>
      <FormTextField
        control={control}
        name="streetLine1"
        label="Edit street address"
        srOnlyLabel
        aria-label="Edit street address"
        className="min-h-9 px-2.5 text-xs"
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <FormTextField
          control={control}
          name="city"
          label="Edit city"
          srOnlyLabel
          aria-label="Edit city"
          className="min-h-9 px-2.5 text-xs"
        />
        <FormTextField
          control={control}
          name="country"
          label="Edit country"
          srOnlyLabel
          aria-label="Edit country"
          className="min-h-9 px-2.5 text-xs"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          disabled={disabled || isSubmitting}
          className="min-h-9 px-3 text-xs font-bold text-navy-deep"
        >
          Save
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          className="min-h-9 px-3 text-xs font-bold text-navy"
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}

export function AddressesManagerView({
  initialAddresses,
}: {
  readonly initialAddresses: readonly AddressView[]
}) {
  const router = useRouter()
  const [addresses, setAddresses] = useState(initialAddresses)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)

  const createForm = useForm<
    z.input<typeof addressFormSchema>,
    unknown,
    z.output<typeof addressFormSchema>
  >({
    resolver: zodResolver(addressFormSchema),
    defaultValues: {
      label: "",
      companyName: "",
      contactName: "",
      streetLine1: "",
      city: "",
      country: "",
      phone: "",
    },
  })

  async function handleCreate(values: z.output<typeof addressFormSchema>) {
    setError(null)
    try {
      const created = await webApiFetch<AddressView>("/addresses", {
        method: "POST",
        body: JSON.stringify({
          label: values.label.trim(),
          companyName: values.companyName.trim(),
          contactName: values.contactName.trim(),
          streetLine1: values.streetLine1.trim(),
          city: values.city.trim(),
          country: values.country.trim(),
          phone: values.phone?.trim() || null,
        }),
      })
      setAddresses((prev) => [created, ...prev])
      createForm.setValue("label", "")
      createForm.setValue("streetLine1", "")
      createForm.setValue("city", "")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to save address.")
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

  async function handleSaveEdit(addressId: string, values: z.output<typeof addressFormSchema>) {
    setError(null)
    setSubmitting(true)
    try {
      const updated = await webApiFetch<AddressView>(`/addresses/${addressId}`, {
        method: "PATCH",
        body: JSON.stringify({
          label: values.label.trim(),
          companyName: values.companyName.trim(),
          contactName: values.contactName.trim(),
          streetLine1: values.streetLine1.trim(),
          city: values.city.trim(),
          country: values.country.trim(),
          phone: values.phone?.trim() || null,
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
    <div className="flex flex-col gap-6">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
        <div className="flex flex-col gap-3">
          {addresses.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center">
                <MapPin className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
                <h2 className="mt-3 text-base font-bold text-navy">No saved addresses yet</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Save collection and receiving locations. Existing booking snapshots remain intact
                  if an address is updated or removed.
                </p>
              </CardContent>
            </Card>
          ) : (
            addresses.map((addr) => (
              <Card key={addr.id}>
                <CardContent className="flex flex-col gap-3 p-5 text-xs">
                  {editingId === addr.id ? (
                    <AddressEditForm
                      addr={addr}
                      disabled={submitting}
                      onSave={(values) => handleSaveEdit(addr.id, values)}
                      onCancel={() => setEditingId(null)}
                    />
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
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setEditingId(addr.id)}
                          className="min-h-9 gap-1 px-3 text-xs font-bold text-navy"
                        >
                          <Pencil className="size-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void handleDelete(addr.id)}
                          className="min-h-9 gap-1 border-red-200 bg-red-50 px-3 text-xs font-bold text-red-900 hover:bg-red-100"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))
          )}
        </div>

        <Card className="h-fit">
          <CardContent className="p-6">
            <form onSubmit={createForm.handleSubmit(handleCreate)} className="flex flex-col gap-3">
              <h2 className="text-base font-bold text-navy">Add saved location</h2>
              <FormTextField
                control={createForm.control}
                name="label"
                label="Location label"
                srOnlyLabel
                aria-label="Location label"
                placeholder="Location label (e.g. Lagos Warehouse)"
                required
                className="min-h-10"
              />
              <FormTextField
                control={createForm.control}
                name="companyName"
                label="Company name"
                srOnlyLabel
                aria-label="Company name"
                placeholder="Company name"
                required
                className="min-h-10"
              />
              <FormTextField
                control={createForm.control}
                name="contactName"
                label="Site contact name"
                srOnlyLabel
                aria-label="Site contact name"
                placeholder="Site contact name"
                required
                className="min-h-10"
              />
              <FormTextField
                control={createForm.control}
                name="streetLine1"
                label="Street address"
                srOnlyLabel
                aria-label="Street address"
                placeholder="Street address"
                required
                className="min-h-10"
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <FormTextField
                  control={createForm.control}
                  name="city"
                  label="City"
                  srOnlyLabel
                  aria-label="City"
                  placeholder="City"
                  required
                  className="min-h-10"
                />
                <FormTextField
                  control={createForm.control}
                  name="country"
                  label="Country"
                  srOnlyLabel
                  aria-label="Country"
                  placeholder="Country"
                  required
                  className="min-h-10"
                />
              </div>
              <FormTextField
                control={createForm.control}
                name="phone"
                type="tel"
                label="Contact phone"
                srOnlyLabel
                aria-label="Contact phone"
                placeholder="Phone (optional)"
                className="min-h-10"
              />
              <Button
                type="submit"
                disabled={createForm.formState.isSubmitting}
                className="min-h-10 w-full text-xs font-bold text-navy-deep"
              >
                Save location
              </Button>
            </form>
          </CardContent>
        </Card>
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
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-navy">
            <Bell className="size-4 text-orange-text" aria-hidden="true" />
            <span>{unreadCount} unread notifications</span>
          </div>
          {unreadCount > 0 ? (
            <Button
              type="button"
              variant="navy"
              onClick={() => void markAllRead()}
              className="min-h-9 gap-1.5 px-4 text-xs font-bold"
            >
              <Check className="size-3.5" aria-hidden="true" />
              <span>Mark all as read</span>
            </Button>
          ) : null}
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

      {items.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-xs text-muted-foreground">
            You are caught up. Notifications from booking confirmations, milestones, and deliveries
            appear here.
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {items.map((item) => (
            <Card
              key={item.id}
              className={item.readAt ? "bg-white" : "border-orange/40 bg-amber-50/40"}
            >
              <CardContent className="flex flex-wrap items-start justify-between gap-4 p-5 text-xs">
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
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void markIdsRead([item.id])}
                      className="min-h-8 bg-white px-3 text-xs font-bold text-navy"
                    >
                      Mark read
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">Read</span>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

const exceptionNotesFormSchema = z.object({
  nextAction: z.string().max(500).optional(),
  lastCustomerUpdate: z.string().max(500).optional(),
})

function ExceptionNotesForm({
  item,
  disabled,
  onSave,
}: {
  readonly item: ExceptionItemView
  readonly disabled: boolean
  readonly onSave: (values: z.output<typeof exceptionNotesFormSchema>) => Promise<void>
}) {
  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof exceptionNotesFormSchema>,
    unknown,
    z.output<typeof exceptionNotesFormSchema>
  >({
    resolver: zodResolver(exceptionNotesFormSchema),
    defaultValues: {
      nextAction: item.nextAction ?? "",
      lastCustomerUpdate: item.lastCustomerUpdate ?? "",
    },
  })

  return (
    <form
      onSubmit={handleSubmit(onSave)}
      className="grid gap-2 border-t border-border pt-3 sm:grid-cols-3"
    >
      <FormTextField
        control={control}
        name="nextAction"
        label={`Next action for ${item.id}`}
        srOnlyLabel
        aria-label={`Next action for ${item.id}`}
        placeholder="Next operational action"
        className="min-h-9 px-3 text-xs"
      />
      <FormTextField
        control={control}
        name="lastCustomerUpdate"
        label={`Last customer update for ${item.id}`}
        srOnlyLabel
        aria-label={`Last customer update for ${item.id}`}
        placeholder="Last customer communication"
        className="min-h-9 px-3 text-xs"
      />
      <Button
        type="submit"
        disabled={disabled || isSubmitting}
        className="min-h-9 px-3 text-xs font-bold text-navy-deep"
      >
        Save handoff notes
      </Button>
    </form>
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
      <Card>
        <CardContent className="p-6 text-xs text-muted-foreground">
          No active or historical exception queue items for assigned companies.
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {items.map((item) => (
        <Card key={item.id}>
          <CardContent className="flex flex-col gap-3 p-5 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-orange-text uppercase">
                    {item.exceptionType.replaceAll("_", " ")}
                  </span>
                  <Badge
                    variant="outline"
                    className="bg-surface text-xs font-bold text-navy capitalize"
                  >
                    {item.status.replaceAll("_", " ")}
                  </Badge>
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
                  <Button
                    type="button"
                    variant="outline"
                    disabled={updatingId === item.id}
                    onClick={() =>
                      void updateException(item.id, {
                        status: "in_progress",
                        ownerStaffId: currentUserId,
                      })
                    }
                    className="min-h-8 bg-white px-3 text-xs font-bold text-navy"
                  >
                    Take over
                  </Button>
                  <Button
                    type="button"
                    variant="navy"
                    disabled={updatingId === item.id}
                    onClick={() => void updateException(item.id, { status: "resolved" })}
                    className="min-h-8 px-3 text-xs font-bold"
                  >
                    Resolve
                  </Button>
                </div>
              ) : null}
            </div>

            {item.status !== "resolved" ? (
              <ExceptionNotesForm
                item={item}
                disabled={updatingId === item.id}
                onSave={(values) =>
                  updateException(item.id, {
                    nextAction: values.nextAction ?? "",
                    lastCustomerUpdate: values.lastCustomerUpdate ?? "",
                  })
                }
              />
            ) : null}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
