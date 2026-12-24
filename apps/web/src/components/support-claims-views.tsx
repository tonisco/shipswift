"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import {
  AlertTriangle,
  CheckCircle2,
  LifeBuoy,
  MessageSquare,
  Scale,
  ShieldAlert,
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
import {
  CLAIM_STATUSES,
  CLAIM_TYPES,
  INVOICE_DISPUTE_STATUSES,
  SUPPORT_TICKET_STATUSES,
} from "@/contracts/billing"
import {
  formatMinorAmount,
  getCurrencyMajorStep,
  minorToMajorInput,
  parseMajorInputToMinor,
} from "@/contracts/money"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  ClaimView,
  InvoiceDisputeView,
  InvoiceView,
  LossPolicyView,
} from "@/server/modules/billing/domain/billing"
import type { SupportTicketView } from "@/server/modules/support/domain/support"

export interface SupportCompanyOption {
  readonly id: string
  readonly name: string
}

export interface SupportShipmentOption {
  readonly id: string
  readonly reference: string
  readonly companyId: string
}

function formatMoney(currency: string, minor: number): string {
  return formatMinorAmount(currency, minor)
}

function parseMajorToMinor(raw: string, currency: string): number {
  return parseMajorInputToMinor(raw, currency)
}

function generateIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "Not set"
  const d = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(d.getTime())) return "Not set"
  return d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "resolved":
    case "approved":
    case "settled":
    case "resolved_adjusted":
    case "resolved_upheld":
    case "eligible":
      return "border-emerald-200 bg-emerald-50 text-emerald-900"
    case "declined":
    case "ineligible_origin_intake":
      return "border-red-200 bg-red-50 text-red-900"
    default:
      return "border-amber-200 bg-amber-50 text-amber-900"
  }
}

const createSupportTicketFormSchema = z.object({
  companyId: z.string(),
  shipmentId: z.string(),
  subject: z.string().trim().min(3, "Enter a ticket subject (at least 3 characters).").max(200),
  message: z.string().trim().min(2, "Enter an initial message.").max(2000),
})

export function SupportTicketsDirectoryView({
  portal,
  initialTickets,
  companies,
  shipments,
  isStaff,
}: {
  readonly portal: "client" | "admin"
  readonly initialTickets: readonly SupportTicketView[]
  readonly companies: readonly SupportCompanyOption[]
  readonly shipments: readonly SupportShipmentOption[]
  readonly isStaff: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [error, setError] = useState<string | null>(null)

  const {
    control,
    handleSubmit,
    setValue,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof createSupportTicketFormSchema>,
    unknown,
    z.output<typeof createSupportTicketFormSchema>
  >({
    resolver: zodResolver(createSupportTicketFormSchema),
    defaultValues: {
      companyId: companies[0]?.id ?? "",
      shipmentId: "",
      subject: "",
      message: "",
    },
  })

  const watchedCompanyId = useWatch({ control, name: "companyId" }) ?? ""
  const prevCompanyRef = useRef(watchedCompanyId)

  useEffect(() => {
    if (prevCompanyRef.current !== watchedCompanyId) {
      prevCompanyRef.current = watchedCompanyId
      setValue("shipmentId", "")
    }
  }, [watchedCompanyId, setValue])

  const filteredShipments = watchedCompanyId
    ? shipments.filter((s) => s.companyId === watchedCompanyId)
    : shipments

  async function onCreate(values: z.output<typeof createSupportTicketFormSchema>) {
    setError(null)
    try {
      const created = await webApiFetch<SupportTicketView>("/tickets", {
        method: "POST",
        body: JSON.stringify({
          ...(values.companyId ? { companyId: values.companyId } : {}),
          ...(values.shipmentId ? { shipmentId: values.shipmentId } : {}),
          subject: values.subject.trim(),
          message: values.message.trim(),
        }),
      })
      router.push(`${base}/support/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to open support ticket.")
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <div className="flex flex-col gap-4">
        {initialTickets.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="p-8 text-center">
              <LifeBuoy className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <h2 className="mt-3 text-base font-bold text-navy">No support tickets yet</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Open a ticket to coordinate with ShipSwift operations and finance teams.
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="divide-y divide-border">
              {initialTickets.map((ticket) => (
                <div
                  key={ticket.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-navy">
                        {ticket.reference}
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold capitalize ${statusBadgeClass(ticket.status)}`}
                      >
                        {ticket.status.replace(/_/g, " ")}
                      </Badge>
                    </div>
                    <h2 className="text-base font-bold text-navy">
                      <Link href={`${base}/support/${ticket.id}`} className="hover:underline">
                        {ticket.subject}
                      </Link>
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {ticket.companyName}
                      {ticket.shipmentReference ? ` · Shipment ${ticket.shipmentReference}` : ""} ·
                      Updated {formatDateTime(ticket.updatedAt)}
                    </p>
                  </div>
                  <Link
                    href={`${base}/support/${ticket.id}`}
                    className="inline-flex h-11 shrink-0 items-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
                  >
                    Open thread
                  </Link>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      <Card aria-label="Open support ticket" className="h-fit">
        <CardContent className="p-5">
          <form onSubmit={handleSubmit(onCreate)} className="flex flex-col gap-4">
            <h2 className="text-base font-bold text-navy">
              {isStaff ? "Create ticket for customer" : "Open a support ticket"}
            </h2>
            {error ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
                {error}
              </div>
            ) : null}
            <FormSelectField
              control={control}
              name="companyId"
              label="Company"
              labelClassName="text-sm font-semibold text-navy"
              className="h-11 bg-surface"
              options={companies.map((c) => ({ value: c.id, label: c.name }))}
            />
            <FormSelectField
              control={control}
              name="shipmentId"
              label="Related shipment (optional)"
              labelClassName="text-sm font-semibold text-navy"
              className="h-11 bg-surface"
              options={[
                { value: "", label: "General inquiry" },
                ...filteredShipments.map((s) => ({ value: s.id, label: s.reference })),
              ]}
            />
            <FormTextField
              control={control}
              name="subject"
              label="Subject"
              required
              placeholder="Customs documentation question"
              labelClassName="text-sm font-semibold text-navy"
              className="h-11 bg-surface"
            />
            <FormTextareaField
              control={control}
              name="message"
              rows={4}
              label="Initial message"
              required
              labelClassName="text-sm font-semibold text-navy"
              className="bg-surface"
            />
            <Button
              type="submit"
              disabled={isSubmitting}
              className="h-11 w-full text-sm font-semibold text-navy-deep"
            >
              {isSubmitting ? "Creating..." : "Create support ticket"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

const ticketReplyFormSchema = z.object({
  body: z.string().trim().min(1, "Enter a message.").max(2000),
  isInternal: z.boolean(),
})

const ticketStatusFormSchema = z.object({
  status: z.enum(SUPPORT_TICKET_STATUSES),
})

export function SupportTicketDetailView({
  portal,
  initialTicket,
  isStaff,
}: {
  readonly portal: "client" | "admin"
  readonly initialTicket: SupportTicketView
  readonly isStaff: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [ticket, setTicket] = useState(initialTicket)
  const [error, setError] = useState<string | null>(null)

  const replyForm = useForm<
    z.input<typeof ticketReplyFormSchema>,
    unknown,
    z.output<typeof ticketReplyFormSchema>
  >({
    resolver: zodResolver(ticketReplyFormSchema),
    defaultValues: {
      body: "",
      isInternal: false,
    },
  })

  const statusForm = useForm<
    z.input<typeof ticketStatusFormSchema>,
    unknown,
    z.output<typeof ticketStatusFormSchema>
  >({
    resolver: zodResolver(ticketStatusFormSchema),
    defaultValues: {
      status: initialTicket.status,
    },
  })

  const busy = replyForm.formState.isSubmitting || statusForm.formState.isSubmitting

  async function handleReply(values: z.output<typeof ticketReplyFormSchema>) {
    setError(null)
    try {
      const updated = await webApiFetch<SupportTicketView>(`/tickets/${ticket.id}/messages`, {
        method: "POST",
        body: JSON.stringify({
          body: values.body.trim(),
          isInternal: isStaff ? values.isInternal : false,
        }),
      })
      setTicket(updated)
      statusForm.setValue("status", updated.status)
      replyForm.reset({ body: "", isInternal: false })
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to send message.")
    }
  }

  async function handleStatusUpdate(values: z.output<typeof ticketStatusFormSchema>) {
    setError(null)
    try {
      const updated = await webApiFetch<SupportTicketView>(`/tickets/${ticket.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: values.status }),
      })
      setTicket(updated)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to update ticket status.")
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <div className="flex flex-col gap-6">
        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            {error}
          </div>
        ) : null}

        <Card>
          <CardContent className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold text-muted-foreground">
                  {ticket.reference} · {ticket.companyName}
                </p>
                <h2 className="mt-1 text-xl font-bold text-navy">{ticket.subject}</h2>
              </div>
              <Badge
                variant="outline"
                className={`px-3 py-1 text-xs font-semibold capitalize ${statusBadgeClass(ticket.status)}`}
              >
                {ticket.status.replace(/_/g, " ")}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex flex-col gap-4 p-6">
            <h3 className="text-base font-bold text-navy">Conversation history</h3>
            <div className="flex flex-col gap-3">
              {ticket.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-lg border p-4 ${
                    msg.isInternal ? "border-amber-200 bg-amber-50" : "border-border bg-surface"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-bold text-navy">{msg.authorName}</span>
                    <div className="flex items-center gap-2">
                      {msg.isInternal ? (
                        <Badge className="bg-amber-200 text-amber-950">Internal note</Badge>
                      ) : null}
                      <span>{formatDateTime(msg.createdAt)}</span>
                    </div>
                  </div>
                  <p className="mt-2 text-sm whitespace-pre-wrap text-navy">{msg.body}</p>
                </div>
              ))}
            </div>

            <form
              onSubmit={replyForm.handleSubmit(handleReply)}
              className="flex flex-col gap-3 border-t border-border pt-4"
            >
              <FormTextareaField
                control={replyForm.control}
                name="body"
                rows={3}
                label="Add reply"
                required
                placeholder="Write a message on this ticket"
                labelClassName="text-sm font-semibold text-navy"
                className="bg-surface"
              />
              {isStaff ? (
                <FormCheckboxField
                  control={replyForm.control}
                  name="isInternal"
                  label="Record as internal staff-only note (hidden from customers)"
                />
              ) : null}
              <div>
                <Button
                  type="submit"
                  disabled={busy}
                  className="h-11 gap-2 px-5 text-sm font-semibold text-navy-deep"
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  Post message
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <aside aria-label="Ticket workflow actions" className="flex flex-col gap-4">
        <Card>
          <CardContent className="p-5">
            <h3 className="text-sm font-bold tracking-wide text-navy uppercase">Ticket details</h3>
            <dl className="mt-3 flex flex-col gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Created by</dt>
                <dd className="font-semibold text-navy">{ticket.createdByName}</dd>
              </div>
              {ticket.shipmentId ? (
                <div>
                  <dt className="text-xs text-muted-foreground">Shipment</dt>
                  <dd className="font-semibold text-navy">
                    <Link href={`${base}/shipments/${ticket.shipmentId}`} className="underline">
                      {ticket.shipmentReference ?? ticket.shipmentId}
                    </Link>
                  </dd>
                </div>
              ) : null}
            </dl>
          </CardContent>
        </Card>

        {isStaff ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={statusForm.handleSubmit(handleStatusUpdate)}
                className="flex flex-col gap-3"
              >
                <h3 className="text-base font-bold text-navy">Update ticket status</h3>
                <FormSelectField
                  control={statusForm.control}
                  name="status"
                  label="Status"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                  options={SUPPORT_TICKET_STATUSES.map((s) => ({
                    value: s,
                    label: s.replace(/_/g, " "),
                  }))}
                />
                <Button
                  type="submit"
                  variant="navy"
                  disabled={busy}
                  className="h-11 w-full text-sm font-semibold"
                >
                  Save status
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}
      </aside>
    </div>
  )
}

const createClaimFormSchema = z.object({
  companyId: z.string(),
  shipmentId: z.string().min(1, "Select a shipment."),
  claimType: z.enum(CLAIM_TYPES),
  claimedLossMajor: z.string().min(1, "Enter claimed loss amount."),
  subject: z.string().trim().min(3, "Enter a claim subject.").max(200),
  description: z.string().trim().min(5, "Describe the claim.").max(2000),
})

const lossPolicyFormSchema = z.object({
  companySharePercent: z
    .number()
    .gt(0, "Company share percentage must be between 0 and 100.")
    .lte(100, "Company share percentage cannot exceed 100."),
  termsSummary: z.string().trim().min(5, "Enter policy terms summary.").max(1000),
})

export function ClaimsDirectoryView({
  portal,
  initialClaims,
  initialPolicy,
  companies,
  shipments,
  canConfigurePolicy,
}: {
  readonly portal: "client" | "admin"
  readonly initialClaims: readonly ClaimView[]
  readonly initialPolicy: LossPolicyView | null
  readonly companies: readonly SupportCompanyOption[]
  readonly shipments: readonly SupportShipmentOption[]
  readonly canConfigurePolicy: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const keyRef = useRef<string | null>(null)

  const [policy, setPolicy] = useState(initialPolicy)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const claimForm = useForm<
    z.input<typeof createClaimFormSchema>,
    unknown,
    z.output<typeof createClaimFormSchema>
  >({
    resolver: zodResolver(createClaimFormSchema),
    defaultValues: {
      companyId: companies[0]?.id ?? "",
      shipmentId: shipments[0]?.id ?? "",
      claimType: "damaged_cargo",
      claimedLossMajor: "1000.00",
      subject: "",
      description: "",
    },
  })

  const policyForm = useForm<
    z.input<typeof lossPolicyFormSchema>,
    unknown,
    z.output<typeof lossPolicyFormSchema>
  >({
    resolver: zodResolver(lossPolicyFormSchema),
    defaultValues: {
      companySharePercent: initialPolicy ? initialPolicy.companySharePercent : 20,
      termsSummary: initialPolicy?.termsSummary ?? "",
    },
  })

  const watchedCompanyId = useWatch({ control: claimForm.control, name: "companyId" }) ?? ""
  const prevCompanyRef = useRef(watchedCompanyId)

  useEffect(() => {
    if (prevCompanyRef.current !== watchedCompanyId) {
      prevCompanyRef.current = watchedCompanyId
      const firstShip = shipments.find((s) => s.companyId === watchedCompanyId)
      claimForm.setValue("shipmentId", firstShip?.id ?? "")
    }
  }, [watchedCompanyId, shipments, claimForm])

  const filteredShipments = watchedCompanyId
    ? shipments.filter((s) => s.companyId === watchedCompanyId)
    : shipments

  const busy = claimForm.formState.isSubmitting || policyForm.formState.isSubmitting

  async function handleSavePolicy(values: z.output<typeof lossPolicyFormSchema>) {
    setError(null)
    setMessage(null)
    try {
      const updated = await webApiFetch<LossPolicyView>("/loss-policies", {
        method: "POST",
        body: JSON.stringify({
          companySharePercent: values.companySharePercent,
          termsSummary: values.termsSummary.trim(),
        }),
      })
      setPolicy(updated)
      setMessage(`Published active loss-sharing policy v${updated.version}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to publish loss policy.")
    }
  }

  async function handleCreateClaim(values: z.output<typeof createClaimFormSchema>) {
    setError(null)
    setMessage(null)
    const claimedLossMinor = parseMajorToMinor(values.claimedLossMajor, "USD")
    if (!Number.isInteger(claimedLossMinor) || claimedLossMinor < 0) {
      setError("Enter a valid claimed loss amount.")
      return
    }
    if (!keyRef.current) {
      keyRef.current = generateIdempotencyKey("claim-create")
    }
    try {
      const created = await webApiFetch<ClaimView>("/claims", {
        method: "POST",
        headers: { "Idempotency-Key": keyRef.current },
        body: JSON.stringify({
          ...(values.companyId ? { companyId: values.companyId } : {}),
          shipmentId: values.shipmentId,
          claimType: values.claimType,
          subject: values.subject.trim(),
          description: values.description.trim(),
          claimedLossMinor,
          currency: "USD",
        }),
      })
      keyRef.current = null
      router.push(`${base}/claims/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to submit claim.")
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="flex flex-col gap-6">
        <Card className={policy ? "border-border bg-white" : "border-amber-200 bg-amber-50"}>
          <CardContent className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-navy">Active cargo loss-sharing policy</h2>
              {policy ? (
                <Badge
                  variant="outline"
                  className="border-emerald-200 bg-emerald-50 px-3 py-0.5 text-xs font-semibold text-emerald-900"
                >
                  v{policy.version} · {policy.companySharePercent}% company share
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-red-200 bg-red-50 px-3 py-0.5 text-xs font-semibold text-red-900"
                >
                  Unconfigured — claim payout approvals blocked
                </Badge>
              )}
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              {policy
                ? policy.termsSummary
                : "Finance or configuration administration must publish a non-zero loss-sharing percentage between 0.01% and 100% before claim payouts can be assessed or approved."}
            </p>
          </CardContent>
        </Card>

        {initialClaims.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="p-8 text-center">
              <ShieldAlert className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <h2 className="mt-3 text-base font-bold text-navy">No claims filed</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Shipment loss and delay claims appear here with intake eligibility and two-person
                finance assessment tracking.
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="divide-y divide-border">
              {initialClaims.map((claim) => (
                <div
                  key={claim.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-navy">
                        {claim.reference}
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold capitalize ${statusBadgeClass(claim.status)}`}
                      >
                        {claim.status.replace(/_/g, " ")}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold capitalize ${statusBadgeClass(claim.intakeEligibility)}`}
                      >
                        {claim.intakeEligibility.replace(/_/g, " ")}
                      </Badge>
                    </div>
                    <h2 className="text-base font-bold text-navy">
                      <Link href={`${base}/claims/${claim.id}`} className="hover:underline">
                        {claim.subject}
                      </Link>
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {claim.companyName} · Shipment {claim.shipmentReference} · Claimed{" "}
                      {formatMoney(claim.currency, claim.claimedLossMinor)}
                      {claim.calculatedCompanyShareMinor !== null
                        ? ` · Company share ${formatMoney(claim.currency, claim.calculatedCompanyShareMinor)}`
                        : ""}
                    </p>
                  </div>
                  <Link
                    href={`${base}/claims/${claim.id}`}
                    className="inline-flex h-11 shrink-0 items-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
                  >
                    Open claim
                  </Link>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      <aside aria-label="Claims and policy actions" className="flex flex-col gap-6">
        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            {message}
          </div>
        ) : null}

        <Card>
          <CardContent className="p-5">
            <form
              onSubmit={(event) => void claimForm.handleSubmit(handleCreateClaim)(event)}
              className="flex flex-col gap-4"
            >
              <h3 className="text-base font-bold text-navy">Submit cargo claim</h3>
              <FormSelectField
                control={claimForm.control}
                name="companyId"
                label="Company"
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
                options={companies.map((c) => ({ value: c.id, label: c.name }))}
              />
              <FormSelectField
                control={claimForm.control}
                name="shipmentId"
                label="Shipment"
                required
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
                options={[
                  { value: "", label: "Select shipment" },
                  ...filteredShipments.map((s) => ({ value: s.id, label: s.reference })),
                ]}
              />
              <FormSelectField
                control={claimForm.control}
                name="claimType"
                label="Claim type"
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
                options={CLAIM_TYPES.map((t) => ({
                  value: t,
                  label: t.replace(/_/g, " "),
                }))}
              />
              <FormTextField
                control={claimForm.control}
                name="claimedLossMajor"
                type="number"
                step="0.01"
                min="0"
                valueAsNumber={false}
                label="Claimed loss (USD)"
                required
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
              />
              <FormTextField
                control={claimForm.control}
                name="subject"
                label="Subject"
                required
                placeholder="Carton water damage at delivery"
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
              />
              <FormTextareaField
                control={claimForm.control}
                name="description"
                rows={3}
                label="Description"
                required
                labelClassName="text-sm font-semibold text-navy"
                className="bg-surface"
              />
              <Button
                type="submit"
                disabled={busy || filteredShipments.length === 0}
                className="h-11 w-full text-sm font-semibold text-navy-deep"
              >
                Submit claim
              </Button>
            </form>
          </CardContent>
        </Card>

        {canConfigurePolicy ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={policyForm.handleSubmit(handleSavePolicy)}
                className="flex flex-col gap-3"
              >
                <h3 className="text-sm font-bold text-navy">
                  Configure active loss-sharing policy
                </h3>
                <FormTextField
                  control={policyForm.control}
                  name="companySharePercent"
                  type="number"
                  step="0.5"
                  min="0.01"
                  max="100"
                  label="Company share percentage (0.01–100)"
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <FormTextareaField
                  control={policyForm.control}
                  name="termsSummary"
                  rows={3}
                  label="Policy terms summary"
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="bg-surface p-2"
                />
                <Button
                  type="submit"
                  variant="navy"
                  disabled={busy}
                  className="h-11 w-full text-sm font-semibold"
                >
                  Publish policy version
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}
      </aside>
    </div>
  )
}

const claimMessageFormSchema = z.object({
  body: z.string().trim().min(1, "Enter a message.").max(2000),
  isInternal: z.boolean(),
})

const claimOpsFormSchema = z.object({
  status: z.enum(["under_review", "more_info_needed"]),
  note: z.string().trim().min(2, "Enter a review note.").max(1000),
})

const claimAssessmentFormSchema = z.object({
  claimedLossMajor: z.string().min(1),
  recoveryMajor: z.string().min(1),
  assessmentReason: z.string().trim().min(3, "Enter assessment rationale.").max(1000),
})

const claimSettleFormSchema = z.object({
  settlementReference: z.string().trim().min(2, "Enter settlement reference.").max(120),
  settledMajor: z.string().min(1, "Enter settled amount."),
})

export function ClaimDetailView({
  portal,
  initialClaim,
  currentUserId,
  isStaff,
  canManageFinance,
}: {
  readonly portal: "client" | "admin"
  readonly initialClaim: ClaimView
  readonly currentUserId: string
  readonly isStaff: boolean
  readonly canManageFinance: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [claim, setClaim] = useState(initialClaim)
  const [decisionBusy, setDecisionBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [decisionReason, setDecisionReason] = useState("")

  const messageForm = useForm<
    z.input<typeof claimMessageFormSchema>,
    unknown,
    z.output<typeof claimMessageFormSchema>
  >({
    resolver: zodResolver(claimMessageFormSchema),
    defaultValues: { body: "", isInternal: false },
  })

  const opsForm = useForm<
    z.input<typeof claimOpsFormSchema>,
    unknown,
    z.output<typeof claimOpsFormSchema>
  >({
    resolver: zodResolver(claimOpsFormSchema),
    defaultValues: { status: "under_review", note: "" },
  })

  const assessmentForm = useForm<
    z.input<typeof claimAssessmentFormSchema>,
    unknown,
    z.output<typeof claimAssessmentFormSchema>
  >({
    resolver: zodResolver(claimAssessmentFormSchema),
    defaultValues: {
      claimedLossMajor: minorToMajorInput(initialClaim.currency, initialClaim.claimedLossMinor),
      recoveryMajor: minorToMajorInput(initialClaim.currency, 0),
      assessmentReason: "",
    },
  })

  const settleForm = useForm<
    z.input<typeof claimSettleFormSchema>,
    unknown,
    z.output<typeof claimSettleFormSchema>
  >({
    resolver: zodResolver(claimSettleFormSchema),
    defaultValues: {
      settlementReference: "",
      settledMajor: minorToMajorInput(
        initialClaim.currency,
        initialClaim.calculatedCompanyShareMinor ?? 0,
      ),
    },
  })

  const selfApprovalBlocked = claim.assessedById !== null && claim.assessedById === currentUserId
  const decisionKeyRef = useRef<{ fingerprint: string; key: string } | null>(null)
  const busy =
    decisionBusy ||
    messageForm.formState.isSubmitting ||
    opsForm.formState.isSubmitting ||
    assessmentForm.formState.isSubmitting ||
    settleForm.formState.isSubmitting

  async function handleAddMessage(values: z.output<typeof claimMessageFormSchema>) {
    setError(null)
    try {
      const updated = await webApiFetch<ClaimView>(`/claims/${claim.id}/messages`, {
        method: "POST",
        body: JSON.stringify({
          body: values.body.trim(),
          isInternal: isStaff ? values.isInternal : false,
        }),
      })
      setClaim(updated)
      messageForm.reset({ body: "", isInternal: false })
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to add claim message.")
    }
  }

  async function runDecision(payload: Record<string, unknown>, successText: string) {
    setError(null)
    setMessage(null)
    setDecisionBusy(true)
    try {
      const fingerprint = JSON.stringify(payload)
      if (!decisionKeyRef.current || decisionKeyRef.current.fingerprint !== fingerprint) {
        decisionKeyRef.current = {
          fingerprint,
          key: generateIdempotencyKey("claim-dec"),
        }
      }
      const updated = await webApiFetch<ClaimView>(`/claims/${claim.id}/decision`, {
        method: "POST",
        headers: { "Idempotency-Key": decisionKeyRef.current.key },
        body: fingerprint,
      })
      decisionKeyRef.current = null
      setClaim(updated)
      if (updated.calculatedCompanyShareMinor !== null) {
        settleForm.setValue(
          "settledMajor",
          minorToMajorInput(updated.currency, updated.calculatedCompanyShareMinor),
        )
      }
      setMessage(successText)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Claim action failed.")
    } finally {
      setDecisionBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="flex flex-col gap-6">
        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}
        {message ? (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{message}</span>
          </div>
        ) : null}

        <Card>
          <CardContent className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold text-muted-foreground">
                  {claim.reference} · {claim.companyName}
                </p>
                <h2 className="mt-1 text-xl font-bold text-navy">{claim.subject}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="outline"
                  className={`px-3 py-1 text-xs font-semibold capitalize ${statusBadgeClass(claim.intakeEligibility)}`}
                >
                  Intake: {claim.intakeEligibility.replace(/_/g, " ")}
                </Badge>
                <Badge
                  variant="outline"
                  className={`px-3 py-1 text-xs font-semibold capitalize ${statusBadgeClass(claim.status)}`}
                >
                  {claim.status.replace(/_/g, " ")}
                </Badge>
              </div>
            </div>

            <p className="mt-4 text-sm text-navy">{claim.description}</p>

            <dl className="mt-5 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Claimed loss
                </dt>
                <dd className="mt-1 font-bold text-navy">
                  {formatMoney(claim.currency, claim.claimedLossMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Eligible net loss
                </dt>
                <dd className="mt-1 font-semibold text-navy">
                  {claim.eligibleNetLossMinor !== null
                    ? formatMoney(claim.currency, claim.eligibleNetLossMinor)
                    : "Not assessed"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Policy share
                </dt>
                <dd className="mt-1 font-semibold text-navy">
                  {claim.policyPercentage !== null ? `${claim.policyPercentage}%` : "Pending"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Company share
                </dt>
                <dd className="mt-1 font-bold text-navy">
                  {claim.calculatedCompanyShareMinor !== null
                    ? formatMoney(claim.currency, claim.calculatedCompanyShareMinor)
                    : "Pending"}
                </dd>
              </div>
            </dl>

            {claim.assessmentReason || claim.decisionReason ? (
              <div className="mt-4 flex flex-col gap-1 rounded-lg border border-border bg-surface p-3 text-xs text-navy">
                {claim.assessmentReason ? (
                  <p>
                    <strong>Finance assessment:</strong> {claim.assessmentReason}
                  </p>
                ) : null}
                {claim.decisionReason ? (
                  <p>
                    <strong>Lead decision:</strong> {claim.decisionReason}
                  </p>
                ) : null}
                {claim.settlementReference ? (
                  <p>
                    <strong>Settlement ref:</strong> {claim.settlementReference} (
                    {formatMoney(claim.currency, claim.settledMinor ?? 0)})
                  </p>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex flex-col gap-4 p-6">
            <h3 className="text-base font-bold text-navy">Claim communication log</h3>
            <div className="flex flex-col gap-3">
              {claim.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-lg border p-4 ${
                    msg.isInternal ? "border-amber-200 bg-amber-50" : "border-border bg-surface"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-bold text-navy">{msg.authorName}</span>
                    <span>
                      {msg.isInternal ? "Internal note · " : ""}
                      {formatDateTime(msg.createdAt)}
                    </span>
                  </div>
                  <p className="mt-2 text-sm whitespace-pre-wrap text-navy">{msg.body}</p>
                </div>
              ))}
            </div>

            <form
              onSubmit={messageForm.handleSubmit(handleAddMessage)}
              className="flex flex-col gap-3 border-t border-border pt-4"
            >
              <FormTextareaField
                control={messageForm.control}
                name="body"
                rows={3}
                label="Post update or evidence note"
                required
                labelClassName="text-sm font-semibold text-navy"
                className="bg-surface"
              />
              {isStaff ? (
                <FormCheckboxField
                  control={messageForm.control}
                  name="isInternal"
                  label="Internal staff note (hidden from customers)"
                />
              ) : null}
              <div>
                <Button
                  type="submit"
                  variant="navy"
                  disabled={busy}
                  className="h-11 px-5 text-sm font-semibold"
                >
                  Post claim message
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <aside aria-label="Claim workflow actions" className="flex flex-col gap-6">
        <Card>
          <CardContent className="p-5 text-sm">
            <h3 className="text-sm font-bold tracking-wide text-navy uppercase">Linked shipment</h3>
            <p className="mt-2">
              <Link
                href={`${base}/shipments/${claim.shipmentId}`}
                className="font-semibold underline"
              >
                {claim.shipmentReference}
              </Link>
            </p>
          </CardContent>
        </Card>

        {isStaff && !CLAIM_STATUSES.slice(-2).includes(claim.status as "declined" | "settled") ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={(event) =>
                  void opsForm.handleSubmit((values) =>
                    runDecision(
                      {
                        action: "operational_review",
                        status: values.status,
                        note: values.note.trim(),
                      },
                      "Updated claim operational review status.",
                    ),
                  )(event)
                }
                className="flex flex-col gap-3"
              >
                <h3 className="text-sm font-bold text-navy">Operational review</h3>
                <FormSelectField
                  control={opsForm.control}
                  name="status"
                  label="Status"
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                  options={[
                    { value: "under_review", label: "Under review" },
                    { value: "more_info_needed", label: "More info needed" },
                  ]}
                />
                <FormTextField
                  control={opsForm.control}
                  name="note"
                  label="Review note"
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={busy}
                  className="h-11 w-full bg-surface text-sm font-semibold text-navy"
                >
                  Save operational review
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        {canManageFinance &&
        claim.status !== "approved" &&
        claim.status !== "declined" &&
        claim.status !== "settled" ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={(event) =>
                  void assessmentForm.handleSubmit((values) =>
                    runDecision(
                      {
                        action: "prepare_assessment",
                        claimedLossMinor: parseMajorToMinor(
                          values.claimedLossMajor,
                          claim.currency,
                        ),
                        documentedRecoveryMinor: parseMajorToMinor(
                          values.recoveryMajor,
                          claim.currency,
                        ),
                        assessmentReason: values.assessmentReason.trim(),
                      },
                      "Prepared finance loss-share assessment for second-approver signoff.",
                    ),
                  )(event)
                }
                className="flex flex-col gap-3"
              >
                <h3 className="text-sm font-bold text-navy">Prepare loss-share assessment</h3>
                <FormTextField
                  control={assessmentForm.control}
                  name="claimedLossMajor"
                  type="number"
                  step={getCurrencyMajorStep(claim.currency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Claimed loss (${claim.currency})`}
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <FormTextField
                  control={assessmentForm.control}
                  name="recoveryMajor"
                  type="number"
                  step={getCurrencyMajorStep(claim.currency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Documented recovery (${claim.currency})`}
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <FormTextareaField
                  control={assessmentForm.control}
                  name="assessmentReason"
                  rows={2}
                  label="Assessment rationale"
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="bg-surface p-2"
                />
                <Button
                  type="submit"
                  variant="navy"
                  disabled={busy}
                  className="h-11 w-full text-sm font-semibold"
                >
                  Submit assessment
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        {canManageFinance && claim.status === "assessment_pending_approval" ? (
          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              <h3 className="text-sm font-bold text-navy">Two-person finance decision</h3>
              {selfApprovalBlocked ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                  You prepared this assessment. A second finance user must approve it.
                </p>
              ) : null}
              <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Decision reason
                <textarea
                  rows={2}
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder="Verified intake and supporting evidence"
                  className="mt-1 w-full rounded-lg border border-border bg-surface p-2 text-sm font-normal text-navy"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  disabled={busy || selfApprovalBlocked || decisionReason.trim().length < 3}
                  onClick={() =>
                    void runDecision(
                      { action: "approve", decisionReason: decisionReason.trim() },
                      "Approved claim loss-share payout.",
                    )
                  }
                  className="h-11 text-sm font-semibold text-navy-deep"
                >
                  Approve
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || decisionReason.trim().length < 3}
                  onClick={() =>
                    void runDecision(
                      { action: "decline", decisionReason: decisionReason.trim() },
                      "Declined claim.",
                    )
                  }
                  className="h-11 border-red-200 bg-red-50 text-sm font-semibold text-red-900 hover:bg-red-100"
                >
                  Decline
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {canManageFinance && claim.status === "approved" ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={(event) =>
                  void settleForm.handleSubmit((values) =>
                    runDecision(
                      {
                        action: "settle",
                        settlementReference: values.settlementReference.trim(),
                        settledMinor: parseMajorToMinor(values.settledMajor, claim.currency),
                      },
                      "Settled approved claim.",
                    ),
                  )(event)
                }
                className="flex flex-col gap-3"
              >
                <h3 className="text-sm font-bold text-navy">Settle approved claim</h3>
                <FormTextField
                  control={settleForm.control}
                  name="settlementReference"
                  label="Settlement reference"
                  required
                  placeholder="CLM-PAY-1004"
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <FormTextField
                  control={settleForm.control}
                  name="settledMajor"
                  type="number"
                  step="0.01"
                  min="0.01"
                  valueAsNumber={false}
                  label={`Settled amount (${claim.currency})`}
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <Button
                  type="submit"
                  disabled={busy}
                  className="h-11 w-full text-sm font-semibold text-navy-deep"
                >
                  Record claim settlement
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}
      </aside>
    </div>
  )
}

const createDisputeFormSchema = z.object({
  invoiceId: z.string().min(1, "Select an invoice."),
  questionedMajor: z.string().min(1, "Enter questioned amount."),
  reason: z
    .string()
    .trim()
    .min(5, "Explain the disputed amount (at least 5 characters).")
    .max(2000),
})

export function InvoiceDisputesDirectoryView({
  portal,
  initialDisputes,
  invoices,
  defaultInvoiceId,
}: {
  readonly portal: "client" | "admin"
  readonly initialDisputes: readonly InvoiceDisputeView[]
  readonly invoices: readonly InvoiceView[]
  readonly defaultInvoiceId?: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const keyRef = useRef<string | null>(null)
  const disputableInvoices = invoices.filter((i) => i.status !== "draft")
  const [error, setError] = useState<string | null>(null)

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof createDisputeFormSchema>,
    unknown,
    z.output<typeof createDisputeFormSchema>
  >({
    resolver: zodResolver(createDisputeFormSchema),
    defaultValues: {
      invoiceId: defaultInvoiceId ?? disputableInvoices[0]?.id ?? "",
      questionedMajor: "100.00",
      reason: "",
    },
  })

  async function onSubmit(values: z.output<typeof createDisputeFormSchema>) {
    setError(null)
    const selectedInvoice = disputableInvoices.find((inv) => inv.id === values.invoiceId)
    const questionedAmountMinor = parseMajorToMinor(
      values.questionedMajor,
      selectedInvoice?.currency ?? "USD",
    )
    if (!Number.isInteger(questionedAmountMinor) || questionedAmountMinor <= 0) {
      setError("Enter a positive questioned amount.")
      return
    }
    if (!keyRef.current) {
      keyRef.current = generateIdempotencyKey("disp")
    }
    try {
      const created = await webApiFetch<InvoiceDisputeView>("/invoice-disputes", {
        method: "POST",
        headers: { "Idempotency-Key": keyRef.current },
        body: JSON.stringify({
          invoiceId: values.invoiceId,
          questionedAmountMinor,
          reason: values.reason.trim(),
        }),
      })
      keyRef.current = null
      router.push(`${base}/invoice-disputes/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to submit invoice dispute.")
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="flex flex-col gap-4">
        {initialDisputes.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="p-8 text-center">
              <Scale className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <h2 className="mt-3 text-base font-bold text-navy">No invoice disputes</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Issued invoice charge questions and finance adjustment decisions appear here.
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="divide-y divide-border">
              {initialDisputes.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-navy">{d.reference}</span>
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold capitalize ${statusBadgeClass(d.status)}`}
                      >
                        {d.status.replace(/_/g, " ")}
                      </Badge>
                    </div>
                    <h2 className="text-base font-bold text-navy">
                      <Link href={`${base}/invoice-disputes/${d.id}`} className="hover:underline">
                        Invoice {d.invoiceNumber} ·{" "}
                        {formatMoney(d.currency, d.questionedAmountMinor)}
                      </Link>
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {d.companyName} · {d.reason}
                    </p>
                  </div>
                  <Link
                    href={`${base}/invoice-disputes/${d.id}`}
                    className="inline-flex h-11 shrink-0 items-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
                  >
                    Open dispute
                  </Link>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      <Card aria-label="Raise invoice dispute" className="h-fit">
        <CardContent className="p-5">
          <form
            onSubmit={(event) => void handleSubmit(onSubmit)(event)}
            className="flex flex-col gap-4"
          >
            <h2 className="text-base font-bold text-navy">Raise an invoice dispute</h2>
            {error ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
                {error}
              </div>
            ) : null}
            <FormSelectField
              control={control}
              name="invoiceId"
              label="Issued invoice"
              required
              labelClassName="text-sm font-semibold text-navy"
              className="h-11 bg-surface"
              options={[
                { value: "", label: "Select invoice" },
                ...disputableInvoices.map((inv) => ({
                  value: inv.id,
                  label: `${inv.invoiceNumber} (${formatMoney(inv.currency, inv.totalMinor)})`,
                })),
              ]}
            />
            <FormTextField
              control={control}
              name="questionedMajor"
              type="number"
              step="0.01"
              min="0.01"
              valueAsNumber={false}
              label="Questioned amount"
              required
              labelClassName="text-sm font-semibold text-navy"
              className="h-11 bg-surface"
            />
            <FormTextareaField
              control={control}
              name="reason"
              rows={3}
              label="Reason"
              required
              labelClassName="text-sm font-semibold text-navy"
              className="bg-surface"
            />
            <Button
              type="submit"
              disabled={isSubmitting || disputableInvoices.length === 0}
              className="h-11 w-full text-sm font-semibold text-navy-deep"
            >
              Submit dispute
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

const disputeDecisionFormSchema = z.object({
  status: z.enum(INVOICE_DISPUTE_STATUSES),
  adjustmentMajor: z.string(),
  decisionNote: z.string().trim().min(2, "Enter a decision note.").max(1000),
  approveAdjustment: z.boolean(),
})

export function InvoiceDisputeDetailView({
  portal,
  initialDispute,
  canManageFinance,
}: {
  readonly portal: "client" | "admin"
  readonly initialDispute: InvoiceDisputeView
  readonly canManageFinance: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [dispute, setDispute] = useState(initialDispute)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const isFinalized = dispute.status === "resolved_adjusted" || dispute.status === "resolved_upheld"

  const {
    control,
    handleSubmit,
    setValue,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof disputeDecisionFormSchema>,
    unknown,
    z.output<typeof disputeDecisionFormSchema>
  >({
    resolver: zodResolver(disputeDecisionFormSchema),
    defaultValues: {
      status: initialDispute.status,
      adjustmentMajor: minorToMajorInput(initialDispute.currency, initialDispute.adjustmentMinor),
      decisionNote: initialDispute.decisionNote ?? "",
      approveAdjustment: false,
    },
  })

  const watchedApproveAdjustment = useWatch({ control, name: "approveAdjustment" }) ?? false

  useEffect(() => {
    if (watchedApproveAdjustment) {
      setValue("adjustmentMajor", minorToMajorInput(dispute.currency, dispute.adjustmentMinor))
    }
  }, [watchedApproveAdjustment, dispute.currency, dispute.adjustmentMinor, setValue])

  async function handleDecision(values: z.output<typeof disputeDecisionFormSchema>) {
    setError(null)
    setMessage(null)
    try {
      const updated = await webApiFetch<InvoiceDisputeView>(
        `/invoice-disputes/${dispute.id}/decision`,
        {
          method: "POST",
          body: JSON.stringify({
            status: values.status,
            decisionNote: values.decisionNote.trim(),
            ...(values.approveAdjustment
              ? { adjustmentMinor: dispute.adjustmentMinor }
              : {
                  adjustmentMinor: parseMajorToMinor(values.adjustmentMajor, dispute.currency) || 0,
                }),
            approveAdjustment: values.approveAdjustment,
          }),
        },
      )
      setDispute(updated)
      setValue("adjustmentMajor", minorToMajorInput(updated.currency, updated.adjustmentMinor))
      setMessage(`Updated dispute ${updated.reference} (${updated.status.replace(/_/g, " ")}).`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to update dispute decision.")
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="flex flex-col gap-6">
        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            {message}
          </div>
        ) : null}

        <Card>
          <CardContent className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold text-muted-foreground">
                  {dispute.reference} · {dispute.companyName}
                </p>
                <h2 className="mt-1 text-xl font-bold text-navy">
                  Dispute on invoice {dispute.invoiceNumber}
                </h2>
              </div>
              <Badge
                variant="outline"
                className={`px-3 py-1 text-xs font-semibold capitalize ${statusBadgeClass(dispute.status)}`}
              >
                {dispute.status.replace(/_/g, " ")}
              </Badge>
            </div>

            <p className="mt-4 text-sm text-navy">{dispute.reason}</p>

            <dl className="mt-5 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Questioned amount
                </dt>
                <dd className="mt-1 font-bold text-navy">
                  {formatMoney(dispute.currency, dispute.questionedAmountMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Credit adjustment
                </dt>
                <dd className="mt-1 font-semibold text-navy">
                  {formatMoney(dispute.currency, dispute.adjustmentMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Invoice link
                </dt>
                <dd className="mt-1 font-semibold text-navy">
                  <Link href={`${base}/invoices/${dispute.invoiceId}`} className="underline">
                    {dispute.invoiceNumber}
                  </Link>
                </dd>
              </div>
            </dl>

            {dispute.decisionNote ? (
              <div className="mt-4 rounded-lg border border-border bg-surface p-3 text-sm text-navy">
                <strong>Finance decision note:</strong> {dispute.decisionNote}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <aside aria-label="Invoice dispute actions" className="flex flex-col gap-4">
        {canManageFinance && !isFinalized ? (
          <Card>
            <CardContent className="p-5">
              <form onSubmit={handleSubmit(handleDecision)} className="flex flex-col gap-4">
                <h3 className="text-base font-bold text-navy">Finance dispute decision</h3>
                <FormSelectField
                  control={control}
                  name="status"
                  label="Status"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                  options={INVOICE_DISPUTE_STATUSES.map((s) => ({
                    value: s,
                    label: s.replace(/_/g, " "),
                  }))}
                />
                <FormTextField
                  control={control}
                  name="adjustmentMajor"
                  type="number"
                  step={getCurrencyMajorStep(dispute.currency)}
                  min="0"
                  valueAsNumber={false}
                  readOnly={watchedApproveAdjustment}
                  label={`Adjustment credit (${dispute.currency})`}
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface read-only:opacity-70"
                />
                <FormTextareaField
                  control={control}
                  name="decisionNote"
                  rows={3}
                  label="Decision note"
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="bg-surface"
                />
                <FormCheckboxField
                  control={control}
                  name="approveAdjustment"
                  label="Approve prepared credit adjustment (requires distinct finance approver)"
                />
                <Button
                  type="submit"
                  disabled={isSubmitting}
                  className="h-11 w-full text-sm font-semibold text-navy-deep"
                >
                  Save dispute decision
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : isFinalized ? (
          <Card>
            <CardContent className="p-5 text-sm text-muted-foreground">
              This dispute decision has been finalized and any approved credit adjustment is locked.
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-5 text-sm text-muted-foreground">
              ShipSwift finance reviews invoice disputes and records approved credit notes against
              the linked invoice balance.
            </CardContent>
          </Card>
        )}
      </aside>
    </div>
  )
}
