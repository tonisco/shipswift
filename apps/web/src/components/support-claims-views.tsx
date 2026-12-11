"use client"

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
import { type FormEvent, useRef, useState } from "react"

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
  ClaimType,
  ClaimView,
  InvoiceDisputeStatus,
  InvoiceDisputeView,
  InvoiceView,
  LossPolicyView,
} from "@/server/modules/billing/domain/billing"
import type {
  SupportTicketStatus,
  SupportTicketView,
} from "@/server/modules/support/domain/support"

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
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "")
  const [shipmentId, setShipmentId] = useState("")
  const [subject, setSubject] = useState("")
  const [message, setMessage] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const filteredShipments = companyId
    ? shipments.filter((s) => s.companyId === companyId)
    : shipments

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const created = await webApiFetch<SupportTicketView>("/tickets", {
        method: "POST",
        body: JSON.stringify({
          ...(companyId ? { companyId } : {}),
          ...(shipmentId ? { shipmentId } : {}),
          subject: subject.trim(),
          message: message.trim(),
        }),
      })
      router.push(`${base}/support/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to open support ticket.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <div className="space-y-4">
        {initialTickets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-white p-8 text-center">
            <LifeBuoy className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No support tickets yet</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Open a ticket to coordinate with ShipSwift operations and finance teams.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-white">
            <div className="divide-y divide-border">
              {initialTickets.map((ticket) => (
                <div
                  key={ticket.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-navy">
                        {ticket.reference}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusBadgeClass(ticket.status)}`}
                      >
                        {ticket.status.replace(/_/g, " ")}
                      </span>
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
          </div>
        )}
      </div>

      <aside
        aria-label="Open support ticket"
        className="rounded-xl border border-border bg-white p-5"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <h2 className="text-base font-bold text-navy">
            {isStaff ? "Create ticket for customer" : "Open a support ticket"}
          </h2>
          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              {error}
            </div>
          ) : null}
          <label className="block text-sm font-semibold text-navy">
            Company
            <select
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value)
                setShipmentId("")
              }}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-navy">
            Related shipment (optional)
            <select
              value={shipmentId}
              onChange={(e) => setShipmentId(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            >
              <option value="">General inquiry</option>
              {filteredShipments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.reference}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-navy">
            Subject
            <input
              type="text"
              required
              minLength={3}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Customs documentation question"
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            />
          </label>
          <label className="block text-sm font-semibold text-navy">
            Initial message
            <textarea
              rows={4}
              required
              minLength={2}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
            />
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            {submitting ? "Creating..." : "Create support ticket"}
          </button>
        </form>
      </aside>
    </div>
  )
}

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
  const [body, setBody] = useState("")
  const [isInternal, setIsInternal] = useState(false)
  const [nextStatus, setNextStatus] = useState<SupportTicketStatus>(initialTicket.status)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<SupportTicketView>(`/tickets/${ticket.id}/messages`, {
        method: "POST",
        body: JSON.stringify({ body: body.trim(), isInternal: isStaff ? isInternal : false }),
      })
      setTicket(updated)
      setNextStatus(updated.status)
      setBody("")
      setIsInternal(false)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to send message.")
    } finally {
      setBusy(false)
    }
  }

  async function handleStatusUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<SupportTicketView>(`/tickets/${ticket.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      })
      setTicket(updated)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to update ticket status.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <div className="space-y-6">
        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            {error}
          </div>
        ) : null}

        <section className="rounded-xl border border-border bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold text-muted-foreground">
                {ticket.reference} · {ticket.companyName}
              </p>
              <h2 className="mt-1 text-xl font-bold text-navy">{ticket.subject}</h2>
            </div>
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold capitalize ${statusBadgeClass(ticket.status)}`}
            >
              {ticket.status.replace(/_/g, " ")}
            </span>
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-border bg-white p-6">
          <h3 className="text-base font-bold text-navy">Conversation history</h3>
          <div className="space-y-3">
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
                      <span className="rounded bg-amber-200 px-2 py-0.5 font-semibold text-amber-950">
                        Internal note
                      </span>
                    ) : null}
                    <span>{formatDateTime(msg.createdAt)}</span>
                  </div>
                </div>
                <p className="mt-2 text-sm whitespace-pre-wrap text-navy">{msg.body}</p>
              </div>
            ))}
          </div>

          <form onSubmit={handleReply} className="space-y-3 border-t border-border pt-4">
            <label className="block text-sm font-semibold text-navy">
              Add reply
              <textarea
                rows={3}
                required
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write a message on this ticket"
                className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
              />
            </label>
            {isStaff ? (
              <label className="flex items-center gap-2 text-sm text-navy">
                <input
                  type="checkbox"
                  checked={isInternal}
                  onChange={(e) => setIsInternal(e.target.checked)}
                />
                Record as internal staff-only note (hidden from customers)
              </label>
            ) : null}
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              Post message
            </button>
          </form>
        </section>
      </div>

      <aside aria-label="Ticket workflow actions" className="space-y-4">
        <div className="rounded-xl border border-border bg-white p-5">
          <h3 className="text-sm font-bold tracking-wide text-navy uppercase">Ticket details</h3>
          <dl className="mt-3 space-y-2 text-sm">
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
        </div>

        {isStaff ? (
          <form
            onSubmit={handleStatusUpdate}
            className="space-y-3 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-base font-bold text-navy">Update ticket status</h3>
            <label className="block text-sm font-semibold text-navy">
              Status
              <select
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value as SupportTicketStatus)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              >
                {SUPPORT_TICKET_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-navy px-4 text-sm font-semibold text-white"
            >
              Save status
            </button>
          </form>
        ) : null}
      </aside>
    </div>
  )
}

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
  const [policyPercent, setPolicyPercent] = useState(
    initialPolicy ? String(initialPolicy.companySharePercent) : "20",
  )
  const [policyTerms, setPolicyTerms] = useState(initialPolicy?.termsSummary ?? "")

  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "")
  const [shipmentId, setShipmentId] = useState(shipments[0]?.id ?? "")
  const [claimType, setClaimType] = useState<ClaimType>("damaged_cargo")
  const [subject, setSubject] = useState("")
  const [description, setDescription] = useState("")
  const [claimedLossMajor, setClaimedLossMajor] = useState("1000.00")

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const filteredShipments = companyId
    ? shipments.filter((s) => s.companyId === companyId)
    : shipments

  async function handleSavePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<LossPolicyView>("/loss-policies", {
        method: "POST",
        body: JSON.stringify({
          companySharePercent: Number(policyPercent),
          termsSummary: policyTerms.trim(),
        }),
      })
      setPolicy(updated)
      setMessage(`Published active loss-sharing policy v${updated.version}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to publish loss policy.")
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateClaim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    const claimedLossMinor = parseMajorToMinor(claimedLossMajor, "USD")
    if (!Number.isInteger(claimedLossMinor) || claimedLossMinor < 0) {
      setError("Enter a valid claimed loss amount.")
      return
    }
    if (!keyRef.current) {
      keyRef.current = generateIdempotencyKey("claim-create")
    }
    setBusy(true)
    try {
      const created = await webApiFetch<ClaimView>("/claims", {
        method: "POST",
        headers: { "Idempotency-Key": keyRef.current },
        body: JSON.stringify({
          ...(companyId ? { companyId } : {}),
          shipmentId,
          claimType,
          subject: subject.trim(),
          description: description.trim(),
          claimedLossMinor,
          currency: "USD",
        }),
      })
      keyRef.current = null
      router.push(`${base}/claims/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to submit claim.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="space-y-6">
        <section
          className={`rounded-xl border p-5 ${
            policy ? "border-border bg-white" : "border-amber-200 bg-amber-50"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-navy">Active cargo loss-sharing policy</h2>
            {policy ? (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-xs font-semibold text-emerald-900">
                v{policy.version} · {policy.companySharePercent}% company share
              </span>
            ) : (
              <span className="rounded-full border border-red-200 bg-red-50 px-3 py-0.5 text-xs font-semibold text-red-900">
                Unconfigured — claim payout approvals blocked
              </span>
            )}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {policy
              ? policy.termsSummary
              : "Finance or configuration administration must publish a non-zero loss-sharing percentage strictly between 0% and 100% before claim payouts can be assessed or approved."}
          </p>
        </section>

        {initialClaims.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-white p-8 text-center">
            <ShieldAlert className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No claims filed</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Shipment loss and delay claims appear here with intake eligibility and two-person
              finance assessment tracking.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-white">
            <div className="divide-y divide-border">
              {initialClaims.map((claim) => (
                <div
                  key={claim.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-navy">
                        {claim.reference}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusBadgeClass(claim.status)}`}
                      >
                        {claim.status.replace(/_/g, " ")}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusBadgeClass(claim.intakeEligibility)}`}
                      >
                        {claim.intakeEligibility.replace(/_/g, " ")}
                      </span>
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
          </div>
        )}
      </div>

      <aside aria-label="Claims and policy actions" className="space-y-6">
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

        <form
          onSubmit={handleCreateClaim}
          className="space-y-4 rounded-xl border border-border bg-white p-5"
        >
          <h3 className="text-base font-bold text-navy">Submit cargo claim</h3>
          <label className="block text-sm font-semibold text-navy">
            Company
            <select
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value)
                const firstShip = shipments.find((s) => s.companyId === e.target.value)
                setShipmentId(firstShip?.id ?? "")
              }}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-navy">
            Shipment
            <select
              required
              value={shipmentId}
              onChange={(e) => setShipmentId(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            >
              <option value="">Select shipment</option>
              {filteredShipments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.reference}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-navy">
            Claim type
            <select
              value={claimType}
              onChange={(e) => setClaimType(e.target.value as ClaimType)}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            >
              {CLAIM_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-navy">
            Claimed loss (USD)
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={claimedLossMajor}
              onChange={(e) => setClaimedLossMajor(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            />
          </label>
          <label className="block text-sm font-semibold text-navy">
            Subject
            <input
              type="text"
              required
              minLength={3}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Carton water damage at delivery"
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            />
          </label>
          <label className="block text-sm font-semibold text-navy">
            Description
            <textarea
              rows={3}
              required
              minLength={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
            />
          </label>
          <button
            type="submit"
            disabled={busy || filteredShipments.length === 0}
            className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            Submit claim
          </button>
        </form>

        {canConfigurePolicy ? (
          <form
            onSubmit={handleSavePolicy}
            className="space-y-3 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-sm font-bold text-navy">Configure active loss-sharing policy</h3>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Company share percentage (1–99)
              <input
                type="number"
                step="0.5"
                min="0.01"
                max="99.99"
                required
                value={policyPercent}
                onChange={(e) => setPolicyPercent(e.target.value)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Policy terms summary
              <textarea
                rows={3}
                required
                minLength={5}
                value={policyTerms}
                onChange={(e) => setPolicyTerms(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-surface p-2 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-navy px-4 text-sm font-semibold text-white"
            >
              Publish policy version
            </button>
          </form>
        ) : null}
      </aside>
    </div>
  )
}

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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const [msgBody, setMsgBody] = useState("")
  const [isInternal, setIsInternal] = useState(false)

  const [opsStatus, setOpsStatus] = useState<"under_review" | "more_info_needed">("under_review")
  const [opsNote, setOpsNote] = useState("")

  const [claimedLossMajor, setClaimedLossMajor] = useState(
    minorToMajorInput(initialClaim.currency, initialClaim.claimedLossMinor),
  )
  const [recoveryMajor, setRecoveryMajor] = useState(minorToMajorInput(initialClaim.currency, 0))
  const [assessmentReason, setAssessmentReason] = useState("")

  const [decisionReason, setDecisionReason] = useState("")
  const [settlementRef, setSettlementRef] = useState("")
  const [settledMajor, setSettledMajor] = useState(
    minorToMajorInput(initialClaim.currency, initialClaim.calculatedCompanyShareMinor ?? 0),
  )

  const selfApprovalBlocked = claim.assessedById !== null && claim.assessedById === currentUserId

  async function handleAddMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<ClaimView>(`/claims/${claim.id}/messages`, {
        method: "POST",
        body: JSON.stringify({
          body: msgBody.trim(),
          isInternal: isStaff ? isInternal : false,
        }),
      })
      setClaim(updated)
      setMsgBody("")
      setIsInternal(false)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to add claim message.")
    } finally {
      setBusy(false)
    }
  }

  async function runDecision(payload: Record<string, unknown>, successText: string) {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<ClaimView>(`/claims/${claim.id}/decision`, {
        method: "POST",
        headers: { "Idempotency-Key": generateIdempotencyKey("claim-dec") },
        body: JSON.stringify(payload),
      })
      setClaim(updated)
      if (updated.calculatedCompanyShareMinor !== null) {
        setSettledMajor(minorToMajorInput(updated.currency, updated.calculatedCompanyShareMinor))
      }
      setMessage(successText)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Claim action failed.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="space-y-6">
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

        <section className="rounded-xl border border-border bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold text-muted-foreground">
                {claim.reference} · {claim.companyName}
              </p>
              <h2 className="mt-1 text-xl font-bold text-navy">{claim.subject}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold capitalize ${statusBadgeClass(claim.intakeEligibility)}`}
              >
                Intake: {claim.intakeEligibility.replace(/_/g, " ")}
              </span>
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold capitalize ${statusBadgeClass(claim.status)}`}
              >
                {claim.status.replace(/_/g, " ")}
              </span>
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
            <div className="mt-4 space-y-1 rounded-lg border border-border bg-surface p-3 text-xs text-navy">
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
        </section>

        <section className="space-y-4 rounded-xl border border-border bg-white p-6">
          <h3 className="text-base font-bold text-navy">Claim communication log</h3>
          <div className="space-y-3">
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

          <form onSubmit={handleAddMessage} className="space-y-3 border-t border-border pt-4">
            <label className="block text-sm font-semibold text-navy">
              Post update or evidence note
              <textarea
                rows={3}
                required
                value={msgBody}
                onChange={(e) => setMsgBody(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
              />
            </label>
            {isStaff ? (
              <label className="flex items-center gap-2 text-sm text-navy">
                <input
                  type="checkbox"
                  checked={isInternal}
                  onChange={(e) => setIsInternal(e.target.checked)}
                />
                Internal staff note (hidden from customers)
              </label>
            ) : null}
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 items-center rounded-lg bg-navy px-5 text-sm font-semibold text-white"
            >
              Post claim message
            </button>
          </form>
        </section>
      </div>

      <aside aria-label="Claim workflow actions" className="space-y-6">
        <div className="rounded-xl border border-border bg-white p-5 text-sm">
          <h3 className="text-sm font-bold tracking-wide text-navy uppercase">Linked shipment</h3>
          <p className="mt-2">
            <Link
              href={`${base}/shipments/${claim.shipmentId}`}
              className="font-semibold underline"
            >
              {claim.shipmentReference}
            </Link>
          </p>
        </div>

        {isStaff && !CLAIM_STATUSES.slice(-2).includes(claim.status as "declined" | "settled") ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void runDecision(
                { action: "operational_review", status: opsStatus, note: opsNote.trim() },
                "Updated claim operational review status.",
              )
            }}
            className="space-y-3 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-sm font-bold text-navy">Operational review</h3>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Status
              <select
                value={opsStatus}
                onChange={(e) =>
                  setOpsStatus(e.target.value as "under_review" | "more_info_needed")
                }
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              >
                <option value="under_review">Under review</option>
                <option value="more_info_needed">More info needed</option>
              </select>
            </label>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Review note
              <input
                type="text"
                required
                minLength={2}
                value={opsNote}
                onChange={(e) => setOpsNote(e.target.value)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy"
            >
              Save operational review
            </button>
          </form>
        ) : null}

        {canManageFinance &&
        claim.status !== "approved" &&
        claim.status !== "declined" &&
        claim.status !== "settled" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void runDecision(
                {
                  action: "prepare_assessment",
                  claimedLossMinor: parseMajorToMinor(claimedLossMajor, claim.currency),
                  documentedRecoveryMinor: parseMajorToMinor(recoveryMajor, claim.currency),
                  assessmentReason: assessmentReason.trim(),
                },
                "Prepared finance loss-share assessment for second-approver signoff.",
              )
            }}
            className="space-y-3 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-sm font-bold text-navy">Prepare loss-share assessment</h3>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Claimed loss ({claim.currency})
              <input
                type="number"
                step={getCurrencyMajorStep(claim.currency)}
                min="0"
                required
                value={claimedLossMajor}
                onChange={(e) => setClaimedLossMajor(e.target.value)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Documented recovery ({claim.currency})
              <input
                type="number"
                step={getCurrencyMajorStep(claim.currency)}
                min="0"
                required
                value={recoveryMajor}
                onChange={(e) => setRecoveryMajor(e.target.value)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Assessment rationale
              <textarea
                rows={2}
                required
                minLength={3}
                value={assessmentReason}
                onChange={(e) => setAssessmentReason(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-surface p-2 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-navy px-4 text-sm font-semibold text-white"
            >
              Submit assessment
            </button>
          </form>
        ) : null}

        {canManageFinance && claim.status === "assessment_pending_approval" ? (
          <div className="space-y-3 rounded-xl border border-border bg-white p-5">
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
              <button
                type="button"
                disabled={busy || selfApprovalBlocked || decisionReason.trim().length < 3}
                onClick={() =>
                  void runDecision(
                    { action: "approve", decisionReason: decisionReason.trim() },
                    "Approved claim loss-share payout.",
                  )
                }
                className="inline-flex h-11 items-center justify-center rounded-lg bg-primary px-3 text-sm font-semibold text-white disabled:opacity-50"
              >
                Approve
              </button>
              <button
                type="button"
                disabled={busy || decisionReason.trim().length < 3}
                onClick={() =>
                  void runDecision(
                    { action: "decline", decisionReason: decisionReason.trim() },
                    "Declined claim.",
                  )
                }
                className="inline-flex h-11 items-center justify-center rounded-lg border border-red-200 bg-red-50 px-3 text-sm font-semibold text-red-900 disabled:opacity-50"
              >
                Decline
              </button>
            </div>
          </div>
        ) : null}

        {canManageFinance && claim.status === "approved" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void runDecision(
                {
                  action: "settle",
                  settlementReference: settlementRef.trim(),
                  settledMinor: parseMajorToMinor(settledMajor, claim.currency),
                },
                "Settled approved claim.",
              )
            }}
            className="space-y-3 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-sm font-bold text-navy">Settle approved claim</h3>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Settlement reference
              <input
                type="text"
                required
                minLength={2}
                value={settlementRef}
                onChange={(e) => setSettlementRef(e.target.value)}
                placeholder="CLM-PAY-1004"
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Settled amount ({claim.currency})
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={settledMajor}
                onChange={(e) => setSettledMajor(e.target.value)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white"
            >
              Record claim settlement
            </button>
          </form>
        ) : null}
      </aside>
    </div>
  )
}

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
  const [invoiceId, setInvoiceId] = useState(defaultInvoiceId ?? disputableInvoices[0]?.id ?? "")
  const [questionedMajor, setQuestionedMajor] = useState("100.00")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const selectedInvoice = disputableInvoices.find((inv) => inv.id === invoiceId)
    const questionedAmountMinor = parseMajorToMinor(
      questionedMajor,
      selectedInvoice?.currency ?? "USD",
    )
    if (!Number.isInteger(questionedAmountMinor) || questionedAmountMinor <= 0) {
      setError("Enter a positive questioned amount.")
      return
    }
    if (!keyRef.current) {
      keyRef.current = generateIdempotencyKey("disp")
    }
    setBusy(true)
    try {
      const created = await webApiFetch<InvoiceDisputeView>("/invoice-disputes", {
        method: "POST",
        headers: { "Idempotency-Key": keyRef.current },
        body: JSON.stringify({
          invoiceId,
          questionedAmountMinor,
          reason: reason.trim(),
        }),
      })
      keyRef.current = null
      router.push(`${base}/invoice-disputes/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to submit invoice dispute.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="space-y-4">
        {initialDisputes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-white p-8 text-center">
            <Scale className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No invoice disputes</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Issued invoice charge questions and finance adjustment decisions appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-white">
            <div className="divide-y divide-border">
              {initialDisputes.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-navy">{d.reference}</span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusBadgeClass(d.status)}`}
                      >
                        {d.status.replace(/_/g, " ")}
                      </span>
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
          </div>
        )}
      </div>

      <aside
        aria-label="Raise invoice dispute"
        className="rounded-xl border border-border bg-white p-5"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <h2 className="text-base font-bold text-navy">Raise an invoice dispute</h2>
          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              {error}
            </div>
          ) : null}
          <label className="block text-sm font-semibold text-navy">
            Issued invoice
            <select
              required
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            >
              <option value="">Select invoice</option>
              {disputableInvoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.invoiceNumber} ({formatMoney(inv.currency, inv.totalMinor)})
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold text-navy">
            Questioned amount
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={questionedMajor}
              onChange={(e) => setQuestionedMajor(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            />
          </label>
          <label className="block text-sm font-semibold text-navy">
            Reason
            <textarea
              rows={3}
              required
              minLength={5}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
            />
          </label>
          <button
            type="submit"
            disabled={busy || disputableInvoices.length === 0}
            className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white disabled:opacity-60"
          >
            Submit dispute
          </button>
        </form>
      </aside>
    </div>
  )
}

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
  const [status, setStatus] = useState<InvoiceDisputeStatus>(initialDispute.status)
  const [decisionNote, setDecisionNote] = useState(initialDispute.decisionNote ?? "")
  const [adjustmentMajor, setAdjustmentMajor] = useState(
    minorToMajorInput(initialDispute.currency, initialDispute.adjustmentMinor),
  )
  const [approveAdjustment, setApproveAdjustment] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const isFinalized = dispute.status === "resolved_adjusted" || dispute.status === "resolved_upheld"

  async function handleDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<InvoiceDisputeView>(
        `/invoice-disputes/${dispute.id}/decision`,
        {
          method: "POST",
          body: JSON.stringify({
            status,
            decisionNote: decisionNote.trim(),
            ...(approveAdjustment
              ? { adjustmentMinor: dispute.adjustmentMinor }
              : {
                  adjustmentMinor: parseMajorToMinor(adjustmentMajor, dispute.currency) || 0,
                }),
            approveAdjustment,
          }),
        },
      )
      setDispute(updated)
      setAdjustmentMajor(minorToMajorInput(updated.currency, updated.adjustmentMinor))
      setMessage(`Updated dispute ${updated.reference} (${updated.status.replace(/_/g, " ")}).`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to update dispute decision.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="space-y-6">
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

        <section className="rounded-xl border border-border bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold text-muted-foreground">
                {dispute.reference} · {dispute.companyName}
              </p>
              <h2 className="mt-1 text-xl font-bold text-navy">
                Dispute on invoice {dispute.invoiceNumber}
              </h2>
            </div>
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold capitalize ${statusBadgeClass(dispute.status)}`}
            >
              {dispute.status.replace(/_/g, " ")}
            </span>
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
        </section>
      </div>

      <aside aria-label="Invoice dispute actions" className="space-y-4">
        {canManageFinance && !isFinalized ? (
          <form
            onSubmit={handleDecision}
            className="space-y-4 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-base font-bold text-navy">Finance dispute decision</h3>
            <label className="block text-sm font-semibold text-navy">
              Status
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as InvoiceDisputeStatus)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              >
                {INVOICE_DISPUTE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-semibold text-navy">
              Adjustment credit ({dispute.currency})
              <input
                type="number"
                step={getCurrencyMajorStep(dispute.currency)}
                min="0"
                readOnly={approveAdjustment}
                value={
                  approveAdjustment
                    ? minorToMajorInput(dispute.currency, dispute.adjustmentMinor)
                    : adjustmentMajor
                }
                onChange={(e) => setAdjustmentMajor(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy read-only:opacity-70"
              />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Decision note
              <textarea
                rows={3}
                required
                minLength={2}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-navy">
              <input
                type="checkbox"
                checked={approveAdjustment}
                onChange={(e) => setApproveAdjustment(e.target.checked)}
              />
              Approve prepared credit adjustment (requires distinct finance approver)
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white"
            >
              Save dispute decision
            </button>
          </form>
        ) : isFinalized ? (
          <div className="rounded-xl border border-border bg-white p-5 text-sm text-muted-foreground">
            This dispute decision has been finalized and any approved credit adjustment is locked.
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-white p-5 text-sm text-muted-foreground">
            ShipSwift finance reviews invoice disputes and records approved credit notes against the
            linked invoice balance.
          </div>
        )}
      </aside>
    </div>
  )
}
