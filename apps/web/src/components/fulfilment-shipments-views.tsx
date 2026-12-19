"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  Package,
  RefreshCw,
  Search,
  Truck,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  FormCheckboxField,
  FormSelectField,
  FormTextareaField,
  FormTextField,
} from "@/components/ui/form-field"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import {
  INTAKE_CONDITIONS,
  isShipmentDispatchReady,
  SHIPMENT_STATUSES,
} from "@/contracts/fulfilment"
import { WebApiError, webApiFetch, webApiFetchPaged } from "@/lib/client-api"
import type {
  CargoInvoiceView,
  CarrierView,
  ShipmentPartyRole,
  ShipmentStatus,
  ShipmentView,
} from "@/server/modules/fulfilment/domain/fulfilment"

function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "Not set"
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return "Not set"
  return date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
}

function formatMoney(currency: string, minor: number): string {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`
}

function shipmentStatusBadgeClass(status: string): string {
  switch (status) {
    case "delivered":
    case "accepted_at_intake":
      return "border-emerald-200 bg-emerald-50 text-emerald-900"
    case "in_transit":
    case "awaiting_pickup":
    case "booked":
    case "submitted":
      return "border-sky-200 bg-sky-50 text-sky-900"
    case "customs_review":
      return "border-amber-200 bg-amber-50 text-amber-900"
    case "rejected_at_intake":
    case "cancelled":
      return "border-red-200 bg-red-50 text-red-900"
    default:
      return "border-border bg-surface text-navy"
  }
}

function generateKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function ShipmentsDirectoryView({
  portal,
  initialShipments,
  initialNextCursor,
  initialQuery = "",
}: {
  readonly portal: "client" | "admin"
  readonly initialShipments: readonly ShipmentView[]
  readonly initialNextCursor: string | null
  readonly initialQuery?: string
}) {
  const base = `/${portal}`
  const [shipments, setShipments] = useState<readonly ShipmentView[]>(initialShipments)
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor)
  const [search, setSearch] = useState(initialQuery)
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [searching, setSearching] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const searchSeqRef = useRef(0)
  const loadMoreSeqRef = useRef(0)
  const mountedRef = useRef(false)

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    const seq = searchSeqRef.current
    const timer = setTimeout(() => {
      void (async () => {
        setSearching(true)
        setError(null)
        try {
          const params = new URLSearchParams({ limit: "25" })
          if (search.trim()) params.set("q", search.trim())
          if (statusFilter !== "all") params.set("status", statusFilter)
          const page = await webApiFetchPaged<ShipmentView[]>(`/shipments?${params.toString()}`)
          if (seq === searchSeqRef.current) {
            setShipments(page.data)
            setNextCursor(page.page.nextCursor)
          }
        } catch (caught) {
          if (seq === searchSeqRef.current) {
            setError(caught instanceof WebApiError ? caught.message : "Unable to load shipments.")
          }
        } finally {
          if (seq === searchSeqRef.current) {
            setSearching(false)
          }
        }
      })()
    }, 200)
    return () => clearTimeout(timer)
  }, [search, statusFilter])

  async function handleLoadMore() {
    if (!nextCursor || loadingMore || searching) return
    const searchSeq = searchSeqRef.current
    const loadSeq = ++loadMoreSeqRef.current
    setLoadingMore(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: "25", cursor: nextCursor })
      if (search.trim()) params.set("q", search.trim())
      if (statusFilter !== "all") params.set("status", statusFilter)
      const page = await webApiFetchPaged<ShipmentView[]>(`/shipments?${params.toString()}`)
      if (searchSeq !== searchSeqRef.current || loadSeq !== loadMoreSeqRef.current) return
      setShipments((prev) => [...prev, ...page.data])
      setNextCursor(page.page.nextCursor)
    } catch (caught) {
      if (searchSeq === searchSeqRef.current && loadSeq === loadMoreSeqRef.current) {
        setError(caught instanceof WebApiError ? caught.message : "Unable to load more shipments.")
      }
    } finally {
      if (loadSeq === loadMoreSeqRef.current) {
        setLoadingMore(false)
      }
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label="Search shipments"
              value={search}
              onChange={(e) => {
                searchSeqRef.current += 1
                loadMoreSeqRef.current += 1
                setLoadingMore(false)
                setSearch(e.target.value)
              }}
              placeholder="Search by shipment reference, origin, or destination..."
              className="min-h-10 pr-3 pl-9"
            />
          </div>
          <div className="flex items-center gap-2">
            <Select
              aria-label="Filter shipments by status"
              value={statusFilter}
              onChange={(e) => {
                searchSeqRef.current += 1
                loadMoreSeqRef.current += 1
                setLoadingMore(false)
                setStatusFilter(e.target.value)
              }}
              className="min-h-10 w-auto px-3 text-xs font-semibold text-navy"
            >
              <option value="all">All statuses</option>
              {SHIPMENT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status.replaceAll("_", " ")}
                </option>
              ))}
            </Select>
            <Link
              href={`${base}/shipments/new`}
              className="inline-flex min-h-10 items-center rounded-md bg-orange px-4 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              New quote request
            </Link>
          </div>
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

      {searching ? (
        <Card>
          <CardContent className="p-6 text-center text-xs text-muted-foreground">
            Searching workspace shipments...
          </CardContent>
        </Card>
      ) : shipments.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center">
            <Truck className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No shipments match this view</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Confirmed bookings create shipment records with live milestones and pickup tracking.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-surface text-muted-foreground">
                  <th className="px-4 py-3 font-bold">Shipment</th>
                  <th className="px-4 py-3 font-bold">Route</th>
                  <th className="px-4 py-3 font-bold">Status</th>
                  <th className="px-4 py-3 font-bold">Next milestone</th>
                  <th className="px-4 py-3 text-right font-bold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shipments.map((shipment) => (
                  <tr key={shipment.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-bold text-navy">{shipment.reference}</div>
                      <div className="text-[11px] text-muted-foreground">{shipment.service}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-navy">
                      {shipment.origin} → {shipment.destination}
                      {shipment.companyName ? (
                        <div className="text-[11px] text-muted-foreground">
                          {shipment.companyName}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant="outline"
                        className={`text-[11px] font-bold capitalize ${shipmentStatusBadgeClass(shipment.status)}`}
                      >
                        {shipment.status.replaceAll("_", " ")}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {shipment.nextMilestone ?? "Pending update"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`${base}/shipments/${shipment.id}`}
                        className="inline-flex items-center gap-1 font-bold text-navy hover:underline"
                      >
                        <span>Open</span>
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {nextCursor ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
                className="min-h-10 bg-white px-5 text-xs font-bold text-navy"
              >
                {loadingMore ? "Loading..." : "Load more shipments"}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

const cargoInvoiceFormSchema = z.object({
  declaredCartonCount: z
    .number()
    .int("Declared carton count must be a whole number.")
    .min(1, "Declare at least 1 carton.")
    .max(100000),
  goodsSummary: z.string().trim().min(2, "Describe the cargo goods.").max(300),
  declaredValueMajor: z.number().min(0, "Declared value cannot be negative.").max(10_000_000),
  replacementConfirmed: z.boolean(),
})

const intakeInspectionFormSchema = z.object({
  observedCartons: z.number().int("Observed cartons must be a whole number.").min(0).max(100000),
  condition: z.enum(INTAKE_CONDITIONS),
  reason: z.string().max(1000).optional(),
  heldCartonsAction: z.string().max(500).optional(),
})

export function ShipmentDetailView({
  portal,
  initialShipment,
  canManageOps,
  viewerCompanyId = null,
}: {
  readonly portal: "client" | "admin"
  readonly initialShipment: ShipmentView
  readonly canManageOps: boolean
  readonly viewerCompanyId?: string | null
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [shipment, setShipment] = useState(initialShipment)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [draftSubmitting, setDraftSubmitting] = useState(false)

  const [replacingInvoiceId, setReplacingInvoiceId] = useState<string | null>(null)
  const [replacementBooking, setReplacementBooking] = useState<{
    readonly id: string
    readonly reference: string
  } | null>(null)

  const cargoInvoiceForm = useForm<
    z.input<typeof cargoInvoiceFormSchema>,
    unknown,
    z.output<typeof cargoInvoiceFormSchema>
  >({
    resolver: zodResolver(cargoInvoiceFormSchema),
    defaultValues: {
      declaredCartonCount: 1,
      goodsSummary: "Commercial cartons",
      declaredValueMajor: 2500,
      replacementConfirmed: false,
    },
  })

  const replacementConfirmed = useWatch({
    control: cargoInvoiceForm.control,
    name: "replacementConfirmed",
  })

  const intakeForm = useForm<
    z.input<typeof intakeInspectionFormSchema>,
    unknown,
    z.output<typeof intakeInspectionFormSchema>
  >({
    resolver: zodResolver(intakeInspectionFormSchema),
    defaultValues: {
      observedCartons: 0,
      condition: "intact",
      reason: "",
      heldCartonsAction: "",
    },
  })

  const roleSet = new Set(shipment.viewerPartyRoles)
  const canSubmitCargoInvoice = canManageOps || roleSet.has("sender")
  const canSeePickup = canManageOps || roleSet.has("sender")
  const canSeeDelivery = canManageOps || roleSet.has("recipient")
  const canViewBooking =
    portal === "admin" || !viewerCompanyId || viewerCompanyId === shipment.companyId
  const isAtOriginIntake = shipment.status === "booked" || shipment.status === "awaiting_pickup"

  const replacementInvoice = shipment.cargoInvoices.find((inv) => inv.replacesInvoiceId !== null)
  const isReplacementShipment = replacementInvoice !== undefined
  const awaitingReplacementIntake =
    !isShipmentDispatchReady({
      isReplacementShipment,
      hasAcceptedReplacementIntake: replacementInvoice?.status === "accepted_at_intake",
    }) &&
    shipment.status !== "cancelled" &&
    shipment.status !== "rejected_at_intake" &&
    shipment.status !== "delivered"

  const submittedInvoiceForInspection =
    shipment.cargoInvoices.find(
      (inv) => inv.status === "submitted" && inv.replacesInvoiceId !== null,
    ) ?? shipment.cargoInvoices.find((inv) => inv.status === "submitted")

  const submitting =
    draftSubmitting || cargoInvoiceForm.formState.isSubmitting || intakeForm.formState.isSubmitting

  async function handleCreateCargoInvoice(values: z.output<typeof cargoInvoiceFormSchema>) {
    setError(null)
    setMessage(null)
    const isReplacement = replacingInvoiceId !== null
    try {
      const created = await webApiFetch<CargoInvoiceView>(
        `/shipments/${shipment.id}/cargo-invoices`,
        {
          method: "POST",
          headers: { "Idempotency-Key": generateKey("ci") },
          body: JSON.stringify({
            declaredCartonCount: values.declaredCartonCount,
            goodsSummary: values.goodsSummary.trim(),
            declaredValueMinor: Math.round(values.declaredValueMajor * 100),
            currency: shipment.currency ?? "USD",
            submitImmediately: true,
            ...(replacingInvoiceId ? { replacesInvoiceId: replacingInvoiceId } : {}),
          }),
        },
      )
      const refreshed = await webApiFetch<ShipmentView>(`/shipments/${shipment.id}`)
      setShipment(refreshed)
      setReplacingInvoiceId(null)
      cargoInvoiceForm.setValue("replacementConfirmed", false)
      if (isReplacement) {
        setReplacementBooking({
          id: created.bookingId,
          reference: created.bookingReference,
        })
        setMessage(
          `Replacement cargo invoice ${created.reference} created on new booking ${created.bookingReference}. Original booking and shipment remain closed.`,
        )
      } else {
        setMessage("Cargo invoice submitted with immutable declared carton count.")
      }
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to submit cargo invoice.")
    }
  }

  async function handleSubmitDraftCargoInvoice(invoiceId: string) {
    setError(null)
    setMessage(null)
    setDraftSubmitting(true)
    try {
      const updated = await webApiFetch<CargoInvoiceView>(
        `/shipments/${shipment.id}/cargo-invoices/${invoiceId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ submit: true }),
        },
      )
      const refreshed = await webApiFetch<ShipmentView>(`/shipments/${shipment.id}`)
      setShipment(refreshed)
      setMessage(`Cargo invoice ${updated.reference} submitted for origin intake inspection.`)
      router.refresh()
    } catch (caught) {
      setError(
        caught instanceof WebApiError ? caught.message : "Unable to submit draft cargo invoice.",
      )
    } finally {
      setDraftSubmitting(false)
    }
  }

  async function handleRecordIntake(
    values: z.output<typeof intakeInspectionFormSchema>,
    cargoInvoiceId: string,
  ) {
    setError(null)
    setMessage(null)
    try {
      const result = await webApiFetch<{ shipmentStatus: ShipmentStatus }>(
        `/shipments/${shipment.id}/intake-inspection`,
        {
          method: "POST",
          headers: { "Idempotency-Key": generateKey("intake") },
          body: JSON.stringify({
            cargoInvoiceId,
            observedCartons: values.observedCartons,
            condition: values.condition,
            reason: values.reason?.trim() || null,
            heldCartonsAction: values.heldCartonsAction?.trim() || null,
          }),
        },
      )
      const refreshed = await webApiFetch<ShipmentView>(`/shipments/${shipment.id}`)
      setShipment(refreshed)
      setMessage(
        `Origin intake inspection recorded (${result.shipmentStatus.replaceAll("_", " ")}).`,
      )
      router.refresh()
    } catch (caught) {
      setError(
        caught instanceof WebApiError ? caught.message : "Unable to record intake inspection.",
      )
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
                  {shipment.reference}
                </span>
                <Badge
                  variant="outline"
                  className={`text-[11px] font-bold capitalize ${shipmentStatusBadgeClass(shipment.status)}`}
                >
                  {shipment.status.replaceAll("_", " ")}
                </Badge>
                {shipment.viewerPartyRoles.map((role) => (
                  <Badge
                    key={role}
                    variant="outline"
                    className="bg-surface text-[10px] font-bold text-navy uppercase"
                  >
                    {role}
                  </Badge>
                ))}
              </div>
              <h2 className="text-2xl font-bold text-navy">
                {shipment.origin} → {shipment.destination}
              </h2>
              <p className="text-xs text-muted-foreground">
                {shipment.service}
                {shipment.carrierName ? ` · Carrier: ${shipment.carrierName}` : ""}
                {shipment.carrierReference ? ` (${shipment.carrierReference})` : ""}
                {shipment.estimatedArrivalAt
                  ? ` · ETA ${formatDateTime(shipment.estimatedArrivalAt)}`
                  : ""}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {canManageOps ? (
                <Link
                  href={`/admin/shipments/${shipment.id}/update`}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep hover:bg-orange-hover"
                >
                  <span>Update milestone & assignment</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              ) : null}
              {canSeeDelivery ? (
                <Link
                  href={`${base}/shipments/${shipment.id}/delivery`}
                  className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
                >
                  Delivery handoff
                </Link>
              ) : null}
              {canViewBooking ? (
                <Link
                  href={`${base}/bookings/${shipment.bookingId}`}
                  className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-slate-50"
                >
                  Booking {shipment.bookingReference}
                </Link>
              ) : null}
            </div>
          </div>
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
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <span>{message}</span>
          {replacementBooking ? (
            <Link
              href={`${base}/bookings/${replacementBooking.id}`}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-navy px-3 text-xs font-bold text-white"
            >
              <span>Open replacement booking {replacementBooking.reference}</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      ) : null}

      {awaitingReplacementIntake && replacementInvoice ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          Origin intake inspection required: inspect and accept replacement cargo invoice{" "}
          <strong>{replacementInvoice.reference}</strong> before dispatching or recording delivery.
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
        <div className="space-y-6">
          {/* Ordered milestone timeline */}
          <div className="rounded-xl border border-border bg-white p-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-navy">Milestone history</h3>
              <span className="text-xs text-muted-foreground">
                Ordered chronologically by event time
              </span>
            </div>
            {shipment.events.length === 0 ? (
              <p className="mt-4 text-xs text-muted-foreground">No milestones recorded yet.</p>
            ) : (
              <ol className="mt-4 space-y-3">
                {shipment.events.map((event) => (
                  <li key={event.id} className="rounded-lg border border-border bg-surface p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="size-4 text-emerald-700" aria-hidden="true" />
                        <span className="text-sm font-bold text-navy">{event.title}</span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold capitalize ${shipmentStatusBadgeClass(event.status)}`}
                        >
                          {event.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Occurred {formatDateTime(event.occurredAt)} · Recorded{" "}
                        {formatDateTime(event.recordedAt)}
                      </div>
                    </div>
                    {event.location ? (
                      <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                        <MapPin className="size-3" aria-hidden="true" />
                        <span>{event.location}</span>
                      </p>
                    ) : null}
                    {event.notes ? <p className="mt-1 text-xs text-navy">{event.notes}</p> : null}
                    {event.internalNote ? (
                      <p className="mt-2 rounded border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-950">
                        <strong>Internal staff note:</strong> {event.internalNote}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* Cargo invoices & origin intake inspection */}
          {canSeePickup ? (
            <div className="space-y-4 rounded-xl border border-border bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-navy">
                    Cargo invoices & origin intake inspection
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Declared carton counts remain immutable once submitted. Discrepancies mark the
                    load rejected at intake until replaced.
                  </p>
                </div>
              </div>

              {shipment.cargoInvoices.length > 0 ? (
                <div className="space-y-3">
                  {shipment.cargoInvoices.map((invoice) => (
                    <div
                      key={invoice.id}
                      className="space-y-2 rounded-lg border border-border bg-surface p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-navy">
                          {invoice.reference} · {invoice.declaredCartonCount} declared cartons
                          {invoice.replacesInvoiceId ? " (Replacement)" : ""}
                        </div>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold capitalize ${shipmentStatusBadgeClass(invoice.status)}`}
                        >
                          {invoice.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <p className="text-muted-foreground">{invoice.goodsSummary}</p>
                      {invoice.intakeInspection ? (
                        <div className="rounded border border-border bg-white p-3">
                          <div className="font-bold text-navy">
                            Intake inspection: observed {invoice.intakeInspection.observedCartons}{" "}
                            of {invoice.intakeInspection.expectedCartons} cartons (
                            {invoice.intakeInspection.condition})
                          </div>
                          {invoice.intakeInspection.reason ? (
                            <p className="mt-1 text-muted-foreground">
                              {invoice.intakeInspection.reason}
                            </p>
                          ) : null}
                          {invoice.intakeInspection.heldCartonsAction ? (
                            <p className="mt-1 text-muted-foreground">
                              Held cargo: {invoice.intakeInspection.heldCartonsAction}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                      {invoice.replacementBookingId ? (
                        <Link
                          href={`${base}/bookings/${invoice.replacementBookingId}`}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-navy/20 bg-white px-3 py-1.5 text-xs font-bold text-navy hover:bg-slate-50"
                        >
                          <span>
                            Replaced on booking {invoice.replacementBookingReference ?? ""}
                          </span>
                          <ArrowRight className="size-3.5" aria-hidden="true" />
                        </Link>
                      ) : invoice.status === "draft" && canSubmitCargoInvoice ? (
                        <Button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleSubmitDraftCargoInvoice(invoice.id)}
                          className="min-h-9 gap-1.5 px-3 text-xs font-bold text-navy-deep"
                        >
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          <span>Submit draft</span>
                        </Button>
                      ) : invoice.status === "rejected_at_intake" && canSubmitCargoInvoice ? (
                        <Button
                          type="button"
                          onClick={() => {
                            setReplacingInvoiceId(invoice.id)
                            cargoInvoiceForm.reset({
                              goodsSummary: invoice.goodsSummary,
                              declaredValueMajor: Number(
                                (invoice.declaredValueMinor / 100).toFixed(2),
                              ),
                              replacementConfirmed: false,
                              declaredCartonCount:
                                invoice.intakeInspection?.observedCartons ??
                                invoice.declaredCartonCount,
                            })
                          }}
                          className="min-h-9 gap-1.5 px-3 text-xs font-bold text-navy-deep"
                        >
                          <RefreshCw className="size-3.5" aria-hidden="true" />
                          <span>Create replacement cargo invoice</span>
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {canManageOps && isAtOriginIntake && submittedInvoiceForInspection ? (
                <form
                  onSubmit={intakeForm.handleSubmit((values) =>
                    handleRecordIntake(values, submittedInvoiceForInspection.id),
                  )}
                  className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
                    <ClipboardCheck className="size-4" aria-hidden="true" />
                    <span>
                      Inspect {submittedInvoiceForInspection.reference} (expected{" "}
                      {submittedInvoiceForInspection.declaredCartonCount} cartons)
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormTextField
                      id="intake-observed"
                      control={intakeForm.control}
                      name="observedCartons"
                      type="number"
                      min={0}
                      label="Observed cartons"
                      required
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10 bg-white"
                    />
                    <FormSelectField
                      id="intake-condition"
                      control={intakeForm.control}
                      name="condition"
                      label="Condition"
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10 bg-white"
                      options={[
                        { value: "intact", label: "Intact" },
                        { value: "shortage", label: "Shortage" },
                        { value: "damaged", label: "Damaged" },
                        { value: "discrepancy", label: "Discrepancy" },
                      ]}
                    />
                  </div>
                  <FormTextField
                    control={intakeForm.control}
                    name="reason"
                    label="Inspection reason"
                    srOnlyLabel
                    aria-label="Inspection reason"
                    placeholder="Inspection notes or discrepancy reason"
                    className="min-h-10 bg-white"
                  />
                  <FormTextField
                    control={intakeForm.control}
                    name="heldCartonsAction"
                    label="Held cartons return or collection note"
                    srOnlyLabel
                    aria-label="Held cartons return or collection note"
                    placeholder="Return / collection note for held cartons (if rejected)"
                    className="min-h-10 bg-white"
                  />
                  <div>
                    <Button
                      type="submit"
                      variant="navy"
                      disabled={submitting}
                      className="min-h-10 px-4 text-xs font-bold"
                    >
                      Record origin intake inspection
                    </Button>
                  </div>
                </form>
              ) : null}

              {canSubmitCargoInvoice &&
              ((isAtOriginIntake && shipment.cargoInvoices.length === 0) ||
                (shipment.status === "rejected_at_intake" && replacingInvoiceId !== null)) ? (
                <form
                  onSubmit={cargoInvoiceForm.handleSubmit(handleCreateCargoInvoice)}
                  className="flex flex-col gap-3 rounded-lg border border-border p-4"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-navy">
                    <Package className="size-4 text-orange-text" aria-hidden="true" />
                    <span>
                      {replacingInvoiceId
                        ? "Submit replacement cargo invoice"
                        : "Submit sender cargo invoice"}
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <FormTextField
                      id="ci-cartons"
                      control={cargoInvoiceForm.control}
                      name="declaredCartonCount"
                      type="number"
                      min={1}
                      label="Declared cartons"
                      required
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                    />
                    <FormTextField
                      id="ci-goods"
                      control={cargoInvoiceForm.control}
                      name="goodsSummary"
                      label="Goods summary"
                      required
                      labelClassName="text-xs font-bold text-navy"
                      containerClassName="sm:col-span-2"
                      className="min-h-10"
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormTextField
                      id="ci-value"
                      control={cargoInvoiceForm.control}
                      name="declaredValueMajor"
                      type="number"
                      min={0}
                      step="0.01"
                      label={`Declared cargo value (${shipment.currency ?? "USD"})`}
                      labelClassName="text-xs font-bold text-navy"
                      className="min-h-10"
                    />
                  </div>
                  {replacingInvoiceId ? (
                    <FormCheckboxField
                      control={cargoInvoiceForm.control}
                      name="replacementConfirmed"
                      label="I confirm the replacement cargo condition, declared carton count, and value reflect physical rework or replacement stock."
                      containerClassName="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-950"
                    />
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="submit"
                      disabled={
                        submitting || (replacingInvoiceId !== null && !replacementConfirmed)
                      }
                      className="min-h-10 px-4 text-xs font-bold text-navy-deep"
                    >
                      Submit cargo invoice
                    </Button>
                    {replacingInvoiceId ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setReplacingInvoiceId(null)
                          cargoInvoiceForm.setValue("replacementConfirmed", false)
                        }}
                        className="min-h-10 px-3 text-xs font-bold text-navy"
                      >
                        Cancel replacement
                      </Button>
                    ) : null}
                  </div>
                </form>
              ) : null}
            </div>
          ) : null}
        </div>

        <aside aria-label="Shipment summary" className="space-y-6">
          <div className="rounded-xl border border-border bg-white p-6">
            <h3 className="text-sm font-bold text-navy">Shipment summary</h3>
            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Next milestone</dt>
                <dd className="text-right font-semibold text-navy">
                  {awaitingReplacementIntake &&
                  replacementInvoice &&
                  (!shipment.nextMilestone ||
                    shipment.nextMilestone === "Origin intake accepted; ready for dispatch")
                    ? `Replacement cargo invoice ${replacementInvoice.reference} requires origin intake inspection before dispatch`
                    : (shipment.nextMilestone ?? "Pending")}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Last milestone</dt>
                <dd className="font-semibold text-navy">
                  {formatDateTime(shipment.lastMilestoneAt)}
                </dd>
              </div>
              {typeof shipment.agreedSellingMinor === "number" && shipment.currency ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Agreed freight total</dt>
                  <dd className="font-semibold text-navy">
                    {formatMoney(shipment.currency, shipment.agreedSellingMinor)}
                  </dd>
                </div>
              ) : null}
              {canManageOps &&
              typeof shipment.estimatedCostMinor === "number" &&
              shipment.currency ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Est. carrier cost</dt>
                  <dd className="font-semibold text-navy">
                    {formatMoney(shipment.currency, shipment.estimatedCostMinor)}
                  </dd>
                </div>
              ) : null}
            </dl>
          </div>

          {canSeePickup ? (
            <div className="rounded-xl border border-border bg-white p-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-navy">Pickups</h3>
                <Link
                  href={`${base}/pickups`}
                  className="text-xs font-bold text-navy hover:underline"
                >
                  All pickups
                </Link>
              </div>
              {shipment.pickups.length === 0 ? (
                <p className="mt-3 text-xs text-muted-foreground">No pickups scheduled yet.</p>
              ) : (
                <ul className="mt-3 space-y-2 text-xs">
                  {shipment.pickups.map((pickup) => (
                    <li
                      key={pickup.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface p-3"
                    >
                      <div>
                        <div className="font-bold text-navy">{pickup.reference}</div>
                        <div className="text-muted-foreground">
                          {formatDateTime(pickup.scheduledDate)} · {pickup.windowLabel}
                        </div>
                      </div>
                      <Link
                        href={`${base}/pickups/${pickup.id}`}
                        className="font-bold text-navy hover:underline"
                      >
                        {pickup.status}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          {canSeeDelivery && shipment.delivery ? (
            <div className="rounded-xl border border-border bg-white p-6">
              <h3 className="text-sm font-bold text-navy">Delivery handoff</h3>
              <dl className="mt-3 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Outcome</dt>
                  <dd className="font-bold text-navy capitalize">
                    {shipment.delivery.outcome.replaceAll("_", " ")}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Received by</dt>
                  <dd className="font-semibold text-navy">{shipment.delivery.receivedByName}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Packages</dt>
                  <dd className="font-semibold text-navy">
                    {shipment.delivery.observedPackages} / {shipment.delivery.expectedPackages}
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  )
}

const shipmentEventFormSchema = z.object({
  status: z.enum(SHIPMENT_STATUSES),
  occurredAt: z.string().optional(),
  title: z.string().trim().min(2, "Enter a milestone title.").max(160),
  location: z.string().max(160).optional(),
  nextMilestone: z.string().max(160).optional(),
  notes: z.string().max(1000).optional(),
  internalNote: z.string().max(1000).optional(),
})

const shipmentAssignmentFormSchema = z.object({
  carrierId: z.string(),
  estimatedArrivalAt: z.string(),
})

export function AdminShipmentUpdateView({
  shipment,
  carriers,
}: {
  readonly shipment: ShipmentView
  readonly carriers: readonly CarrierView[]
}) {
  const router = useRouter()
  const [parties, setParties] = useState(
    shipment.parties.map((party) => ({
      companyId: party.companyId,
      companyName: party.companyName,
      role: party.role,
      active: party.active,
    })),
  )
  const [newPartyCompanyId, setNewPartyCompanyId] = useState("")
  const [newPartyRole, setNewPartyRole] = useState<ShipmentPartyRole>("recipient")
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const eventForm = useForm<
    z.input<typeof shipmentEventFormSchema>,
    unknown,
    z.output<typeof shipmentEventFormSchema>
  >({
    resolver: zodResolver(shipmentEventFormSchema),
    defaultValues: {
      status:
        shipment.status === "delivered" ||
        shipment.status === "cancelled" ||
        shipment.status === "rejected_at_intake"
          ? "in_transit"
          : shipment.status,
      occurredAt: "",
      title: "",
      location: "",
      nextMilestone: shipment.nextMilestone ?? "",
      notes: "",
      internalNote: "",
    },
  })

  const assignmentForm = useForm<
    z.input<typeof shipmentAssignmentFormSchema>,
    unknown,
    z.output<typeof shipmentAssignmentFormSchema>
  >({
    resolver: zodResolver(shipmentAssignmentFormSchema),
    defaultValues: {
      carrierId: shipment.carrierId ?? "",
      estimatedArrivalAt: shipment.estimatedArrivalAt
        ? new Date(shipment.estimatedArrivalAt).toISOString().slice(0, 16)
        : "",
    },
  })

  const submitting = eventForm.formState.isSubmitting || assignmentForm.formState.isSubmitting

  const replacementInvoice = shipment.cargoInvoices.find((inv) => inv.replacesInvoiceId !== null)
  const isReplacementShipment = replacementInvoice !== undefined
  const awaitingReplacementIntake =
    !isShipmentDispatchReady({
      isReplacementShipment,
      hasAcceptedReplacementIntake: replacementInvoice?.status === "accepted_at_intake",
    }) &&
    shipment.status !== "cancelled" &&
    shipment.status !== "rejected_at_intake" &&
    shipment.status !== "delivered"

  async function handleRecordEvent(values: z.output<typeof shipmentEventFormSchema>) {
    setError(null)
    setMessage(null)
    try {
      await webApiFetch(`/shipments/${shipment.id}/events`, {
        method: "POST",
        body: JSON.stringify({
          status: values.status,
          title: values.title.trim(),
          location: values.location?.trim() || null,
          notes: values.notes?.trim() || null,
          internalNote: values.internalNote?.trim() || null,
          nextMilestone: values.nextMilestone?.trim() || null,
          ...(values.occurredAt ? { occurredAt: new Date(values.occurredAt).toISOString() } : {}),
        }),
      })
      setMessage("Milestone event recorded.")
      eventForm.setValue("title", "")
      eventForm.setValue("notes", "")
      eventForm.setValue("internalNote", "")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to record milestone.")
    }
  }

  function handleAddParty() {
    const trimmed = newPartyCompanyId.trim()
    if (!trimmed) return
    setParties((prev) => {
      const idx = prev.findIndex((p) => p.companyId === trimmed && p.role === newPartyRole)
      if (idx >= 0) {
        return prev.map((p, index) => (index === idx ? { ...p, active: true } : p))
      }
      return [...prev, { companyId: trimmed, companyName: null, role: newPartyRole, active: true }]
    })
    setNewPartyCompanyId("")
  }

  async function handleUpdateAssignment(values: z.output<typeof shipmentAssignmentFormSchema>) {
    setError(null)
    setMessage(null)
    try {
      const nextMilestone = eventForm.getValues("nextMilestone")?.trim() || null
      await webApiFetch(`/shipments/${shipment.id}/assignment`, {
        method: "PATCH",
        body: JSON.stringify({
          carrierId: values.carrierId || null,
          estimatedArrivalAt: values.estimatedArrivalAt
            ? new Date(values.estimatedArrivalAt).toISOString()
            : null,
          nextMilestone,
          parties: parties.map((p) => ({
            companyId: p.companyId,
            role: p.role,
            active: p.active,
          })),
        }),
      })
      setMessage("Shipment assignment updated.")
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to update assignment.")
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
              {shipment.reference}
            </span>
            <h2 className="mt-1 text-2xl font-bold text-navy">
              {shipment.origin} → {shipment.destination}
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/admin/shipments/${shipment.id}`}
              className="inline-flex min-h-10 items-center rounded-md border border-border px-4 text-xs font-bold text-navy hover:bg-slate-50"
            >
              Shipment details
            </Link>
            <Link
              href={`/admin/shipments/${shipment.id}/delivery`}
              className="inline-flex min-h-10 items-center rounded-md bg-navy px-4 text-xs font-bold text-white hover:bg-navy-deep"
            >
              Record delivery handoff
            </Link>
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
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          {message}
        </div>
      ) : null}

      {awaitingReplacementIntake ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          Origin intake inspection required: record and accept replacement cargo invoice{" "}
          {replacementInvoice ? <strong>{replacementInvoice.reference}</strong> : null} on{" "}
          <Link href={`/admin/shipments/${shipment.id}`} className="font-bold underline">
            the shipment page
          </Link>{" "}
          before dispatching (in transit / customs review) or recording delivery.
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
        <Card>
          <CardContent className="p-6">
            <form
              onSubmit={eventForm.handleSubmit(handleRecordEvent)}
              className="flex flex-col gap-4"
            >
              <h3 className="text-base font-bold text-navy">Record shipment milestone</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormSelectField
                  id="ev-status"
                  control={eventForm.control}
                  name="status"
                  label="Milestone status"
                  labelClassName="text-xs font-bold text-navy"
                  options={[
                    { value: "booked", label: "Booked" },
                    { value: "awaiting_pickup", label: "Awaiting pickup" },
                    { value: "in_transit", label: "In transit" },
                    { value: "customs_review", label: "Customs review" },
                  ]}
                />
                <FormTextField
                  id="ev-occurred"
                  control={eventForm.control}
                  name="occurredAt"
                  type="datetime-local"
                  label="Event occurred at (optional)"
                  labelClassName="text-xs font-bold text-navy"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <FormTextField
                  id="ev-title"
                  control={eventForm.control}
                  name="title"
                  label="Milestone title"
                  placeholder="Departed origin port"
                  required
                  labelClassName="text-xs font-bold text-navy"
                />
                <FormTextField
                  id="ev-location"
                  control={eventForm.control}
                  name="location"
                  label="Location"
                  placeholder="Shanghai Port"
                  labelClassName="text-xs font-bold text-navy"
                />
              </div>

              <FormTextField
                id="ev-next"
                control={eventForm.control}
                name="nextMilestone"
                label="Next milestone"
                labelClassName="text-xs font-bold text-navy"
              />

              <FormTextareaField
                id="ev-notes"
                control={eventForm.control}
                name="notes"
                rows={2}
                label="Customer-visible milestone notes"
                labelClassName="text-xs font-bold text-navy"
              />

              <FormTextareaField
                id="ev-internal"
                control={eventForm.control}
                name="internalNote"
                rows={2}
                label="Internal staff note (hidden from customers)"
                labelClassName="text-xs font-bold text-navy"
              />

              <div>
                <Button
                  type="submit"
                  disabled={submitting}
                  className="min-h-11 gap-2 px-5 text-xs font-bold text-navy-deep"
                >
                  <span>
                    {eventForm.formState.isSubmitting ? "Recording..." : "Save shipment milestone"}
                  </span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardContent className="p-6">
            <form
              onSubmit={assignmentForm.handleSubmit(handleUpdateAssignment)}
              className="flex flex-col gap-4"
            >
              <h3 className="text-base font-bold text-navy">Carrier & owner assignment</h3>
              <FormSelectField
                id="assign-carrier"
                control={assignmentForm.control}
                name="carrierId"
                label="Assigned carrier"
                labelClassName="text-xs font-bold text-navy"
                options={[
                  { value: "", label: "Unassigned" },
                  ...carriers.map((c) => ({
                    value: c.id,
                    label: `${c.name} (${c.service})`,
                  })),
                ]}
              />
              <FormTextField
                id="assign-eta"
                control={assignmentForm.control}
                name="estimatedArrivalAt"
                type="datetime-local"
                label="Estimated arrival (ETA)"
                labelClassName="text-xs font-bold text-navy"
              />
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <div className="text-xs font-bold text-navy">Shipment party assignments</div>
                {parties.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    {parties.map((party) => (
                      <label
                        key={`${party.companyId}-${party.role}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs"
                      >
                        <span className="truncate text-navy">
                          <strong>{party.role}</strong> · {party.companyName ?? party.companyId}
                        </span>
                        <input
                          type="checkbox"
                          checked={party.active}
                          onChange={(e) =>
                            setParties((prev) =>
                              prev.map((item) =>
                                item.companyId === party.companyId && item.role === party.role
                                  ? { ...item, active: e.target.checked }
                                  : item,
                              ),
                            )
                          }
                          className="size-4 rounded border-border"
                        />
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    No explicit party roles assigned.
                  </p>
                )}
                <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                  <Input
                    type="text"
                    aria-label="Party company ID"
                    placeholder="Company UUID"
                    value={newPartyCompanyId}
                    onChange={(e) => setNewPartyCompanyId(e.target.value)}
                    className="min-h-9 px-2.5 text-xs"
                  />
                  <Select
                    aria-label="Party role"
                    value={newPartyRole}
                    onChange={(e) => setNewPartyRole(e.target.value as ShipmentPartyRole)}
                    className="min-h-9 w-auto px-2 text-xs"
                  >
                    <option value="sender">Sender</option>
                    <option value="recipient">Recipient</option>
                    <option value="payer">Payer</option>
                  </Select>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleAddParty}
                    className="min-h-9 px-3 text-xs font-bold text-navy"
                  >
                    Add
                  </Button>
                </div>
              </div>
              <div>
                <Button
                  type="submit"
                  variant="navy"
                  disabled={submitting}
                  className="min-h-10 px-4 text-xs font-bold"
                >
                  Save assignment
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
