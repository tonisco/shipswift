"use client"

import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  FileSpreadsheet,
  Lock,
  Plus,
  Receipt,
  RotateCcw,
  ShieldCheck,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type FormEvent, useRef, useState } from "react"

import {
  INVOICE_LINE_KINDS,
  INVOICE_STATUSES,
  MANUAL_SETTLEMENT_METHODS,
} from "@/contracts/billing"
import {
  formatMinorAmount,
  getCurrencyMajorStep,
  minorToMajorInput,
  parseMajorInputToMinor,
} from "@/contracts/money"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  InvoiceLineKind,
  InvoiceView,
  PaymentAttemptView,
  ReceiptView,
  RefundRequestView,
  SettlementMethod,
} from "@/server/modules/billing/domain/billing"

export interface BillingCompanyOption {
  readonly id: string
  readonly name: string
}

export interface BillingShipmentOption {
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

function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "Not set"
  const d = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(d.getTime())) return "Not set"
  return d.toLocaleDateString("en-US", { dateStyle: "medium" })
}

function invoiceBadgeClass(status: string): string {
  switch (status) {
    case "paid":
      return "border-emerald-200 bg-emerald-50 text-emerald-900"
    case "issued":
    case "partially_paid":
      return "border-amber-200 bg-amber-50 text-amber-900"
    case "void":
      return "border-red-200 bg-red-50 text-red-900"
    default:
      return "border-border bg-surface text-navy"
  }
}

export function InvoicesDirectoryView({
  portal,
  initialInvoices,
  initialQuery,
  initialStatus,
  canCreateInvoice,
  companies,
  shipments,
  defaultDueDate,
}: {
  readonly portal: "client" | "admin"
  readonly initialInvoices: readonly InvoiceView[]
  readonly initialQuery?: string
  readonly initialStatus?: string
  readonly canCreateInvoice: boolean
  readonly companies: readonly BillingCompanyOption[]
  readonly shipments: readonly BillingShipmentOption[]
  readonly defaultDueDate: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const idempotencyRef = useRef<string | null>(null)

  const [search, setSearch] = useState(initialQuery ?? "")
  const [status, setStatus] = useState(initialStatus ?? "")
  const [showCreate, setShowCreate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "")
  const [shipmentId, setShipmentId] = useState("")
  const [dueDate, setDueDate] = useState(defaultDueDate)
  const [currency, setCurrency] = useState("USD")
  const [description, setDescription] = useState("Freight linehaul and origin handling")
  const [customerAmountMajor, setCustomerAmountMajor] = useState("1000.00")
  const [carrierCostMajor, setCarrierCostMajor] = useState("700.00")
  const [notes, setNotes] = useState("")

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const params = new URLSearchParams()
    if (search.trim()) params.set("q", search.trim())
    if (status) params.set("status", status)
    const qs = params.toString()
    router.push(`${base}/invoices${qs ? `?${qs}` : ""}`)
  }

  async function handleCreateInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const chargeMinor = parseMajorToMinor(customerAmountMajor, currency)
    const costMinor = carrierCostMajor.trim() ? parseMajorToMinor(carrierCostMajor, currency) : 0
    if (!Number.isInteger(chargeMinor) || chargeMinor <= 0) {
      setError("Enter a valid positive customer charge amount.")
      return
    }
    if (!Number.isInteger(costMinor) || costMinor < 0) {
      setError("Carrier cost must be non-negative.")
      return
    }
    if (!idempotencyRef.current) {
      idempotencyRef.current = generateIdempotencyKey("inv-create")
    }

    setCreating(true)
    try {
      const lines = [
        {
          kind: "customer_charge" as const,
          description: description.trim(),
          quantity: 1,
          unitAmountMinor: chargeMinor,
        },
        ...(costMinor > 0
          ? [
              {
                kind: "carrier_cost" as const,
                description: "Carrier linehaul settlement cost",
                quantity: 1,
                unitAmountMinor: costMinor,
              },
            ]
          : []),
      ]
      const created = await webApiFetch<InvoiceView>("/invoices", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyRef.current },
        body: JSON.stringify({
          companyId,
          ...(shipmentId ? { shipmentId } : {}),
          currency,
          dueDate,
          notes: notes.trim() || null,
          estimatedCarrierCostMinor: costMinor,
          lines,
        }),
      })
      idempotencyRef.current = null
      router.push(`${base}/invoices/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to create draft invoice.")
    } finally {
      setCreating(false)
    }
  }

  const companyShipments = companyId
    ? shipments.filter((s) => s.companyId === companyId)
    : shipments

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-white p-5 sm:flex-row sm:items-end sm:justify-between">
        <form onSubmit={applyFilters} className="grid flex-1 gap-3 sm:grid-cols-3">
          <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Search
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Invoice number or company"
              className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            />
          </label>
          <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Status
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
            >
              <option value="">All statuses</option>
              {INVOICE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              className="h-11 w-full rounded-lg border border-border bg-white px-4 text-sm font-semibold text-navy hover:bg-surface"
            >
              Filter
            </button>
          </div>
        </form>

        {canCreateInvoice ? (
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-95"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {showCreate ? "Hide invoice form" : "New draft invoice"}
          </button>
        ) : null}
      </div>

      {canCreateInvoice && showCreate ? (
        <form
          onSubmit={handleCreateInvoice}
          className="space-y-4 rounded-xl border border-border bg-white p-6"
        >
          <h2 className="text-lg font-bold text-navy">Create draft invoice (Finance only)</h2>
          {error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              {error}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-sm font-semibold text-navy">
              Customer company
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
              Linked shipment (optional)
              <select
                value={shipmentId}
                onChange={(e) => setShipmentId(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              >
                <option value="">None</option>
                {companyShipments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.reference}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-semibold text-navy">
              Due date
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <label className="block text-sm font-semibold text-navy sm:col-span-2">
              Charge description
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Customer amount ({currency})
              <input
                type="number"
                step={getCurrencyMajorStep(currency)}
                min="0"
                required
                value={customerAmountMajor}
                onChange={(e) => setCustomerAmountMajor(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Carrier cost ({currency}, finance-only)
              <input
                type="number"
                step={getCurrencyMajorStep(currency)}
                min="0"
                value={carrierCostMajor}
                onChange={(e) => setCarrierCostMajor(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-navy">
              Currency (ISO 3-letter)
              <input
                type="text"
                maxLength={3}
                minLength={3}
                required
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Notes (optional)
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={creating}
            className="inline-flex h-11 items-center rounded-lg bg-navy px-5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            {creating ? "Creating draft..." : "Create draft invoice"}
          </button>
        </form>
      ) : null}

      {initialInvoices.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-white p-8 text-center">
          <FileSpreadsheet className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <h2 className="mt-3 text-base font-bold text-navy">No invoices found</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Issued invoices, payment settlements, and receipts appear here as shipments move through
            billing.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="divide-y divide-border">
            {initialInvoices.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-navy">
                      {inv.invoiceNumber}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${invoiceBadgeClass(inv.status)}`}
                    >
                      {inv.status.replace(/_/g, " ")}
                    </span>
                    {inv.customerApprovalRequired ? (
                      <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                        Adjustment pending customer approval
                      </span>
                    ) : null}
                  </div>
                  <p className="text-sm font-semibold text-navy">
                    {inv.companyName}
                    {inv.shipmentReference ? ` · Shipment ${inv.shipmentReference}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Total {formatMoney(inv.currency, inv.totalMinor)} · Balance{" "}
                    {formatMoney(inv.currency, inv.remainingBalanceMinor)} · Due{" "}
                    {formatDate(inv.dueDate)}
                    {typeof inv.marginMinor === "number"
                      ? ` · Margin ${formatMoney(inv.currency, inv.marginMinor)}`
                      : ""}
                  </p>
                </div>
                <Link
                  href={`${base}/invoices/${inv.id}`}
                  className="inline-flex h-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
                >
                  Open invoice
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function InvoiceDetailView({
  portal,
  initialInvoice,
  initialPaymentAttempts = [],
  initialRefunds = [],
  canManageFinance,
  canApproveCustomerAdjustment,
  defaultSettlementDate,
}: {
  readonly portal: "client" | "admin"
  readonly initialInvoice: InvoiceView
  readonly initialPaymentAttempts?: readonly PaymentAttemptView[]
  readonly initialRefunds?: readonly RefundRequestView[]
  readonly canManageFinance: boolean
  readonly canApproveCustomerAdjustment: boolean
  readonly defaultSettlementDate: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const settlementKeyRef = useRef<string | null>(null)
  const [invoice, setInvoice] = useState(initialInvoice)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const [settlementAmountMajor, setSettlementAmountMajor] = useState(
    minorToMajorInput(initialInvoice.currency, initialInvoice.remainingBalanceMinor),
  )
  const [settlementMethod, setSettlementMethod] = useState<SettlementMethod>("bank_transfer")
  const [externalReference, setExternalReference] = useState("")
  const [settledDate, setSettledDate] = useState(defaultSettlementDate)
  const [evidenceNotes, setEvidenceNotes] = useState("")

  const [carrierCostDesc, setCarrierCostDesc] = useState("")
  const [carrierCostMajor, setCarrierCostMajor] = useState("")

  const [adjKind, setAdjKind] = useState<InvoiceLineKind>("surcharge")
  const [adjDesc, setAdjDesc] = useState("")
  const [adjMajor, setAdjMajor] = useState("")

  async function handleIssueInvoice() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const issued = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}/issue`, {
        method: "POST",
      })
      setInvoice(issued)
      setSettlementAmountMajor(minorToMajorInput(issued.currency, issued.remainingBalanceMinor))
      setMessage(`Issued invoice ${issued.invoiceNumber} with BillingProfile snapshot.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to issue invoice.")
    } finally {
      setBusy(false)
    }
  }

  async function handleRecordSettlement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    const amountMinor = parseMajorToMinor(settlementAmountMajor, invoice.currency)
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      setError("Enter a positive settlement amount.")
      return
    }
    if (evidenceNotes.trim().length < 2) {
      setError("Enter settlement verification notes (at least 2 characters).")
      return
    }
    if (!settlementKeyRef.current) {
      settlementKeyRef.current = generateIdempotencyKey("settle")
    }
    setBusy(true)
    try {
      const res = await webApiFetch<{
        readonly invoice: InvoiceView
        readonly receipt: ReceiptView
      }>(`/invoices/${invoice.id}/settlements`, {
        method: "POST",
        headers: { "Idempotency-Key": settlementKeyRef.current },
        body: JSON.stringify({
          amountMinor,
          method: settlementMethod,
          externalReference: externalReference.trim(),
          settledAt: settledDate,
          evidenceNotes: evidenceNotes.trim() || null,
        }),
      })
      settlementKeyRef.current = null
      setInvoice(res.invoice)
      setSettlementAmountMajor(
        minorToMajorInput(res.invoice.currency, res.invoice.remainingBalanceMinor),
      )
      setExternalReference("")
      setEvidenceNotes("")
      setMessage(`Recorded settlement and issued receipt ${res.receipt.reference}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to record settlement.")
    } finally {
      setBusy(false)
    }
  }

  async function handleAddCarrierCost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    const minor = parseMajorToMinor(carrierCostMajor, invoice.currency)
    if (!Number.isInteger(minor) || minor < 0) {
      setError("Enter a valid non-negative carrier cost.")
      return
    }
    setBusy(true)
    try {
      const updated = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          addCarrierCostLines: [
            {
              kind: "carrier_cost",
              description: carrierCostDesc.trim(),
              quantity: 1,
              unitAmountMinor: minor,
            },
          ],
        }),
      })
      setInvoice(updated)
      setCarrierCostDesc("")
      setCarrierCostMajor("")
      setMessage("Recorded internal carrier cost line for margin reconciliation.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to record carrier cost.")
    } finally {
      setBusy(false)
    }
  }

  async function handleProposeAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    const minor = parseMajorToMinor(adjMajor, invoice.currency)
    if (!Number.isInteger(minor) || minor <= 0) {
      setError("Enter a positive adjustment amount.")
      return
    }
    setBusy(true)
    try {
      const updated = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          proposeAdjustmentLine: {
            kind: adjKind,
            description: adjDesc.trim(),
            quantity: 1,
            unitAmountMinor: minor,
          },
        }),
      })
      setInvoice(updated)
      setAdjDesc("")
      setAdjMajor("")
      setMessage("Prepared separate post-issue adjustment line for approval.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to propose adjustment.")
    } finally {
      setBusy(false)
    }
  }

  async function handleApproveAdjustmentLine(lineId: string) {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}`, {
        method: "PATCH",
        body: JSON.stringify({ approveAdjustmentLineId: lineId }),
      })
      setInvoice(updated)
      setMessage("Finance adjustment approved.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to approve adjustment.")
    } finally {
      setBusy(false)
    }
  }

  async function handleCustomerApproveAdjustment() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}`, {
        method: "PATCH",
        body: JSON.stringify({ customerApproveAdjustment: true }),
      })
      setInvoice(updated)
      setMessage("Customer adjustment approval recorded.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to approve adjustment.")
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
                {invoice.issuingEntity} · {invoice.invoiceNumber}
              </p>
              <h2 className="mt-1 text-xl font-bold text-navy">{invoice.companyName}</h2>
            </div>
            <div className="flex items-center gap-2">
              {invoice.status !== "draft" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-navy">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Issued snapshot locked
                </span>
              ) : null}
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold capitalize ${invoiceBadgeClass(invoice.status)}`}
              >
                {invoice.status.replace(/_/g, " ")}
              </span>
            </div>
          </div>

          <dl className="mt-5 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Total
              </dt>
              <dd className="mt-1 text-base font-bold text-navy">
                {formatMoney(invoice.currency, invoice.totalMinor)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Settled (net)
              </dt>
              <dd className="mt-1 font-semibold text-navy">
                {formatMoney(invoice.currency, invoice.netSettledMinor)}
              </dd>
              {invoice.refundedMinor > 0 ? (
                <p className="mt-0.5 text-xs text-amber-800">
                  Refunded {formatMoney(invoice.currency, invoice.refundedMinor)}
                </p>
              ) : null}
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Credited
              </dt>
              <dd className="mt-1 font-semibold text-navy">
                {formatMoney(invoice.currency, invoice.creditedMinor)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Remaining due
              </dt>
              <dd className="mt-1 text-base font-bold text-navy">
                {formatMoney(invoice.currency, invoice.remainingBalanceMinor)}
              </dd>
            </div>
          </dl>

          {invoice.billingSnapshot ? (
            <div className="mt-4 rounded-lg border border-border bg-surface p-4 text-xs text-navy">
              <p className="font-bold tracking-wide text-muted-foreground uppercase">
                Billed entity snapshot at issue
              </p>
              <p className="mt-1 font-semibold">
                {String(invoice.billingSnapshot.billingName ?? invoice.companyName ?? "Customer")}
                {typeof invoice.billingSnapshot.taxId === "string" && invoice.billingSnapshot.taxId
                  ? ` · Tax ID ${invoice.billingSnapshot.taxId}`
                  : ""}
              </p>
              <p className="text-muted-foreground">
                {[
                  invoice.billingSnapshot.addressLine1,
                  invoice.billingSnapshot.city,
                  invoice.billingSnapshot.country,
                ]
                  .filter((v): v is string => typeof v === "string" && v.length > 0)
                  .join(", ") || "Billing address recorded"}
                {typeof invoice.billingSnapshot.billingEmail === "string" &&
                invoice.billingSnapshot.billingEmail
                  ? ` · ${invoice.billingSnapshot.billingEmail}`
                  : ""}
              </p>
            </div>
          ) : null}
        </section>

        <section className="rounded-xl border border-border bg-white p-6">
          <h3 className="text-base font-bold text-navy">Invoice line items</h3>
          <div className="mt-4 divide-y divide-border">
            {invoice.lines.map((line) => (
              <div
                key={line.id}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-surface px-2 py-0.5 text-xs font-semibold text-navy capitalize">
                      {line.kind.replace(/_/g, " ")}
                    </span>
                    <span className="text-sm font-semibold text-navy">{line.description}</span>
                    {!line.isApproved ? (
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">
                        Pending finance approval
                      </span>
                    ) : line.isCustomerApproved === false ? (
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">
                        Pending customer approval (excluded from total)
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Qty {line.quantity} × {formatMoney(invoice.currency, line.unitAmountMinor)}
                    {line.evidenceNote ? ` · ${line.evidenceNote}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-bold text-navy">
                    {line.kind === "credit" ? "-" : ""}
                    {formatMoney(invoice.currency, line.amountMinor)}
                  </span>
                  {canManageFinance && !line.isApproved ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleApproveAdjustmentLine(line.id)}
                      className="inline-flex h-9 items-center rounded-lg bg-navy px-3 text-xs font-semibold text-white"
                    >
                      Approve adjustment
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>

        {typeof invoice.marginMinor === "number"
          ? (() => {
              const carrierCostLines = invoice.lines.filter((l) => l.kind === "carrier_cost")
              const netBilledMinor = Math.max(0, invoice.totalMinor - invoice.creditedMinor)
              return (
                <section className="rounded-xl border border-border bg-white p-6">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-navy">
                        Carrier cost & margin reconciliation (Finance-only)
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Excluded from customer and operations views. Supports positive and negative
                        margin tracking.
                      </p>
                    </div>
                    <span
                      className={`rounded-full border px-3 py-1 font-mono text-xs font-bold ${
                        invoice.marginMinor < 0
                          ? "border-red-200 bg-red-50 text-red-900"
                          : "border-emerald-200 bg-emerald-50 text-emerald-900"
                      }`}
                    >
                      Gross margin: {formatMoney(invoice.currency, invoice.marginMinor)}
                    </span>
                  </div>
                  <dl className="mt-4 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Customer billed
                      </dt>
                      <dd className="mt-1 font-semibold text-navy">
                        {formatMoney(invoice.currency, netBilledMinor)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Estimated carrier cost
                      </dt>
                      <dd className="mt-1 font-semibold text-navy">
                        {formatMoney(invoice.currency, invoice.estimatedCarrierCostMinor ?? 0)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Actual carrier cost
                      </dt>
                      <dd className="mt-1 font-semibold text-navy">
                        {formatMoney(invoice.currency, invoice.actualCarrierCostMinor ?? 0)}
                      </dd>
                    </div>
                  </dl>
                  {carrierCostLines.length > 0 ? (
                    <div className="mt-4 divide-y divide-border border-t border-border pt-3">
                      {carrierCostLines.map((cl) => (
                        <div key={cl.id} className="flex items-center justify-between py-2 text-sm">
                          <span className="text-navy">{cl.description}</span>
                          <span className="font-mono font-semibold text-navy">
                            {formatMoney(invoice.currency, cl.amountMinor)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </section>
              )
            })()
          : null}

        <section className="rounded-xl border border-border bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-bold text-navy">Settlements & receipts</h3>
            <div className="flex flex-wrap gap-2">
              {portal === "client" &&
              (invoice.status === "issued" || invoice.status === "partially_paid") &&
              invoice.remainingBalanceMinor > 0 ? (
                <Link
                  href={`${base}/invoices/${invoice.id}/pay`}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-navy px-4 text-xs font-semibold text-white hover:opacity-95"
                >
                  <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                  Pay online
                </Link>
              ) : (
                <Link
                  href={`${base}/invoices/${invoice.id}/pay`}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 text-xs font-semibold text-navy hover:bg-white"
                >
                  <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                  Online attempts ({initialPaymentAttempts.length})
                </Link>
              )}
              {portal === "client" && invoice.refundableBalanceMinor > 0 ? (
                <Link
                  href={`${base}/refunds?invoiceId=${invoice.id}`}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 text-xs font-semibold text-navy hover:bg-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Request refund
                </Link>
              ) : null}
            </div>
          </div>
          {invoice.settlements.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              No verified settlements recorded yet.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-border">
              {invoice.settlements.map((st) => (
                <div
                  key={st.id}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-bold text-navy">
                      {st.reference} · {formatMoney(st.currency, st.amountMinor)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {st.method.replace(/_/g, " ")} · External ref {st.externalReference} ·{" "}
                      {formatDate(st.settledAt)}
                    </p>
                  </div>
                  {st.receiptId ? (
                    <Link
                      href={`${base}/receipts/${st.receiptId}`}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 text-xs font-semibold text-navy hover:bg-white"
                    >
                      <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                      View receipt {st.receiptReference}
                    </Link>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {initialPaymentAttempts.length > 0 || initialRefunds.length > 0 ? (
            <div className="mt-5 grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
              {initialPaymentAttempts.length > 0 ? (
                <div>
                  <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                    Recent checkout attempts
                  </p>
                  <div className="mt-2 space-y-2">
                    {initialPaymentAttempts.slice(0, 4).map((att) => (
                      <div key={att.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-navy">
                          {att.reference} ({att.status}) ·{" "}
                          {formatMoney(att.currency, att.amountMinor)}
                        </span>
                        <Link
                          href={`${base}/payments/${att.id}/${att.status === "failed" || att.status === "expired" || att.status === "cancelled" ? "failed" : "pending"}`}
                          className="font-semibold text-navy underline"
                        >
                          View
                        </Link>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {initialRefunds.length > 0 ? (
                <div>
                  <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                    Refund history
                  </p>
                  <div className="mt-2 space-y-2">
                    {initialRefunds.slice(0, 4).map((rf) => (
                      <div key={rf.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-navy">
                          {rf.reference} ({rf.status.replace(/_/g, " ")}) ·{" "}
                          {formatMoney(rf.currency, rf.requestedAmountMinor)}
                        </span>
                        <Link
                          href={`${base}/refunds/${rf.id}`}
                          className="font-semibold text-navy underline"
                        >
                          View
                        </Link>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <aside aria-label="Invoice actions" className="space-y-6">
        {canApproveCustomerAdjustment &&
        invoice.customerApprovalRequired &&
        invoice.lines.some(
          (l) => l.kind === "surcharge" && l.isApproved && l.isCustomerApproved === false,
        ) ? (
          <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-5">
            <h3 className="text-sm font-bold text-amber-950">Adjustment awaiting approval</h3>
            <p className="text-xs text-amber-900">
              Approve this post-issue surcharge on behalf of your company to add it to your payable
              invoice total.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={handleCustomerApproveAdjustment}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-navy px-4 text-sm font-semibold text-white"
            >
              Approve billing adjustment
            </button>
          </div>
        ) : null}

        {canManageFinance && invoice.status === "draft" ? (
          <div className="space-y-3 rounded-xl border border-border bg-white p-5">
            <h3 className="text-base font-bold text-navy">Issue invoice</h3>
            <p className="text-xs text-muted-foreground">
              Snapshots the company BillingProfile and locks customer-facing draft lines.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={handleIssueInvoice}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              Issue invoice now
            </button>
          </div>
        ) : null}

        {canManageFinance &&
        (invoice.status === "issued" || invoice.status === "partially_paid") ? (
          <form
            onSubmit={handleRecordSettlement}
            className="space-y-4 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-base font-bold text-navy">Record verified settlement</h3>
            <label className="block text-sm font-semibold text-navy">
              Amount ({invoice.currency})
              <input
                type="number"
                step={getCurrencyMajorStep(invoice.currency)}
                min="0"
                required
                value={settlementAmountMajor}
                onChange={(e) => setSettlementAmountMajor(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Method
              <select
                value={settlementMethod}
                onChange={(e) => setSettlementMethod(e.target.value as SettlementMethod)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              >
                {MANUAL_SETTLEMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-semibold text-navy">
              External transfer reference
              <input
                type="text"
                required
                minLength={2}
                value={externalReference}
                onChange={(e) => setExternalReference(e.target.value)}
                placeholder="WIRE-2026-8841"
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Settlement date
              <input
                type="date"
                required
                value={settledDate}
                onChange={(e) => setSettledDate(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Verification notes
              <input
                type="text"
                required
                minLength={2}
                value={evidenceNotes}
                onChange={(e) => setEvidenceNotes(e.target.value)}
                placeholder="Bank receipt or wire advice verified"
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy || invoice.remainingBalanceMinor <= 0}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              Record settlement & receipt
            </button>
          </form>
        ) : null}

        {canManageFinance ? (
          <form
            onSubmit={handleAddCarrierCost}
            className="space-y-3 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-sm font-bold text-navy">Add carrier cost bill line</h3>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Carrier bill description
              <input
                type="text"
                required
                value={carrierCostDesc}
                onChange={(e) => setCarrierCostDesc(e.target.value)}
                placeholder="Port detention bill"
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Cost ({invoice.currency})
              <input
                type="number"
                step={getCurrencyMajorStep(invoice.currency)}
                min="0"
                required
                value={carrierCostMajor}
                onChange={(e) => setCarrierCostMajor(e.target.value)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
            >
              Record carrier cost
            </button>
          </form>
        ) : null}

        {canManageFinance && invoice.status !== "draft" && invoice.status !== "void" ? (
          <form
            onSubmit={handleProposeAdjustment}
            className="space-y-3 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-sm font-bold text-navy">Prepare post-issue adjustment</h3>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Adjustment kind
              <select
                value={adjKind}
                onChange={(e) => setAdjKind(e.target.value as InvoiceLineKind)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              >
                {INVOICE_LINE_KINDS.filter((k) => k === "surcharge" || k === "credit").map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Reason / description
              <input
                type="text"
                required
                value={adjDesc}
                onChange={(e) => setAdjDesc(e.target.value)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Amount ({invoice.currency})
              <input
                type="number"
                step={getCurrencyMajorStep(invoice.currency)}
                min="0"
                required
                value={adjMajor}
                onChange={(e) => setAdjMajor(e.target.value)}
                className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
            >
              Submit adjustment for approval
            </button>
          </form>
        ) : null}

        {invoice.status !== "draft" ? (
          <Link
            href={`${base}/invoice-disputes?invoiceId=${invoice.id}`}
            className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-border bg-white px-4 text-sm font-semibold text-navy hover:bg-surface"
          >
            Open or review disputes for this invoice
          </Link>
        ) : null}
      </aside>
    </div>
  )
}

export function ReceiptDetailView({
  portal,
  receipt,
}: {
  readonly portal: "client" | "admin"
  readonly receipt: ReceiptView
}) {
  const base = `/${portal}`
  return (
    <div className="mx-auto max-w-2xl space-y-6 rounded-xl border border-border bg-white p-8">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
        <div>
          <p className="font-mono text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Immutable payment receipt
          </p>
          <h2 className="mt-1 text-2xl font-bold text-navy">{receipt.reference}</h2>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-900">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          Verified settlement
        </span>
      </div>

      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Billed entity snapshot
          </dt>
          <dd className="mt-1 font-semibold text-navy">{receipt.billingNameSnapshot}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Invoice number
          </dt>
          <dd className="mt-1 font-mono font-semibold text-navy">
            {receipt.invoiceNumberSnapshot}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Amount settled
          </dt>
          <dd className="mt-1 text-lg font-bold text-navy">
            {formatMoney(receipt.currency, receipt.amountMinor)}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Remaining balance after settlement
          </dt>
          <dd className="mt-1 font-semibold text-navy">
            {formatMoney(receipt.currency, receipt.remainingBalanceMinorSnapshot)}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Payment method
          </dt>
          <dd className="mt-1 font-semibold text-navy capitalize">
            {receipt.methodSnapshot.replace(/_/g, " ")}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            External reference
          </dt>
          <dd className="mt-1 font-mono font-semibold text-navy">
            {receipt.externalReferenceSnapshot}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Issued at
          </dt>
          <dd className="mt-1 font-semibold text-navy">{formatDate(receipt.issuedAt)}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Original invoice total
          </dt>
          <dd className="mt-1 font-semibold text-navy">
            {formatMoney(receipt.currency, receipt.invoiceTotalMinorSnapshot)}
          </dd>
        </div>
      </dl>

      <div className="border-t border-border pt-4">
        <Link
          href={`${base}/invoices/${receipt.invoiceId}`}
          className="inline-flex h-11 items-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
        >
          Back to invoice {receipt.invoiceNumberSnapshot}
        </Link>
      </div>
    </div>
  )
}
