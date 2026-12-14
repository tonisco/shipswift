"use client"

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type FormEvent, useEffect, useRef, useState } from "react"

import {
  formatMinorAmount,
  getCurrencyMajorStep,
  minorToMajorInput,
  parseMajorInputToMinor,
} from "@/contracts/money"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  InvoiceView,
  PaymentAttemptView,
  RefundRequestView,
} from "@/server/modules/billing/domain/billing"

function formatMoney(currency: string, minor: number): string {
  return formatMinorAmount(currency, minor)
}

function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "Not yet"
  const date = typeof value === "string" ? new Date(value) : value
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date)
}

function generateIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

function paymentStatusBadgeClass(status: PaymentAttemptView["status"]): string {
  switch (status) {
    case "succeeded":
      return "border-emerald-200 bg-emerald-50 text-emerald-900"
    case "failed":
    case "expired":
    case "cancelled":
      return "border-red-200 bg-red-50 text-red-900"
    default:
      return "border-amber-200 bg-amber-50 text-amber-900"
  }
}

function refundStatusBadgeClass(status: RefundRequestView["status"]): string {
  switch (status) {
    case "succeeded":
      return "border-emerald-200 bg-emerald-50 text-emerald-900"
    case "declined":
    case "failed":
      return "border-red-200 bg-red-50 text-red-900"
    case "processing":
    case "approved":
      return "border-blue-200 bg-blue-50 text-blue-900"
    default:
      return "border-amber-200 bg-amber-50 text-amber-900"
  }
}

export function InvoicePayView({
  portal,
  invoice,
  existingAttempts,
  paymentProviderEnabled,
  providerLabel,
}: {
  readonly portal: "client" | "admin"
  readonly invoice: InvoiceView
  readonly existingAttempts: readonly PaymentAttemptView[]
  readonly paymentProviderEnabled: boolean
  readonly providerLabel: string
}) {
  const base = `/${portal}`
  const idempotencyKeyRef = useRef<string | null>(null)
  const [amountMajor, setAmountMajor] = useState(
    minorToMajorInput(invoice.currency, invoice.remainingBalanceMinor),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [createdAttempt, setCreatedAttempt] = useState<PaymentAttemptView | null>(null)

  const isPayable =
    (invoice.status === "issued" || invoice.status === "partially_paid") &&
    invoice.remainingBalanceMinor > 0
  const canStartCheckout = portal === "client" && isPayable && paymentProviderEnabled

  async function handleStartCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)

    const amountMinor = parseMajorInputToMinor(amountMajor, invoice.currency)
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      setError("Enter a positive payment amount.")
      return
    }
    if (amountMinor > invoice.remainingBalanceMinor) {
      setError(
        `Amount cannot exceed remaining invoice balance (${formatMoney(invoice.currency, invoice.remainingBalanceMinor)}).`,
      )
      return
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateIdempotencyKey("checkout")
    }

    setBusy(true)
    try {
      const attempt = await webApiFetch<PaymentAttemptView>(`/invoices/${invoice.id}/checkout`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKeyRef.current },
        body: JSON.stringify({ amountMinor, portal }),
      })
      idempotencyKeyRef.current = null
      if (attempt.status === "failed") {
        setError(attempt.failureMessage ?? "Checkout could not start. Try again.")
        return
      }
      setCreatedAttempt(attempt)
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not start online checkout.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-xs font-semibold text-muted-foreground">
            {invoice.invoiceNumber} · {invoice.companyName}
          </p>
          <h2 className="mt-1 text-xl font-bold text-navy">
            Remaining balance: {formatMoney(invoice.currency, invoice.remainingBalanceMinor)}
          </h2>
        </div>
        <Link
          href={`${base}/invoices/${invoice.id}`}
          className="inline-flex h-11 items-center rounded-lg border border-border bg-white px-4 text-sm font-semibold text-navy hover:bg-surface"
        >
          Back to invoice
        </Link>
      </div>

      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {!paymentProviderEnabled ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
          <p className="font-bold">Online card checkout is not configured ({providerLabel})</p>
          <p className="mt-1">
            Use bank transfer or verified settlement via finance until an online gateway provider is
            configured on the server.
          </p>
        </div>
      ) : null}

      {portal === "admin" ? (
        <div className="rounded-xl border border-border bg-white p-5 text-sm text-muted-foreground">
          Finance and operations users monitor and reconcile customer checkout attempts here.
          Customer payers launch hosted checkout from the client portal.
        </div>
      ) : null}

      {createdAttempt ? (
        <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
            <div>
              <h3 className="text-base font-bold text-emerald-950">
                Checkout session {createdAttempt.reference}{" "}
                {createdAttempt.checkoutUrl ? "created" : "awaiting confirmation"}
              </h3>
              <p className="mt-1 text-sm text-emerald-900">
                Amount:{" "}
                <strong>{formatMoney(createdAttempt.currency, createdAttempt.amountMinor)}</strong>{" "}
                via {createdAttempt.provider}.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            {createdAttempt.checkoutUrl && (
              <a
                href={createdAttempt.checkoutUrl}
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-navy px-5 text-sm font-semibold text-white hover:opacity-95"
              >
                Continue to hosted checkout
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            )}
            <Link
              href={`${base}/payments/${createdAttempt.id}/pending`}
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-border bg-white px-4 text-sm font-semibold text-navy hover:bg-surface"
            >
              Track payment status
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {canStartCheckout ? (
        <form
          onSubmit={handleStartCheckout}
          className="space-y-4 rounded-xl border border-border bg-white p-6"
        >
          <div className="flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-navy" aria-hidden="true" />
            <h3 className="text-base font-bold text-navy">
              Start hosted online payment ({providerLabel})
            </h3>
          </div>
          <p className="text-xs text-muted-foreground">
            You can pay the full balance or enter a partial payment amount. Completion is only
            recorded after verified webhook confirmation from the payment provider.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-navy">
              Payment amount ({invoice.currency})
              <input
                type="number"
                step={getCurrencyMajorStep(invoice.currency)}
                min="0"
                required
                value={amountMajor}
                onChange={(e) => setAmountMajor(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-navy px-5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
              >
                {busy ? "Creating session..." : "Proceed to secure checkout"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </form>
      ) : null}

      <section className="rounded-xl border border-border bg-white p-6">
        <h3 className="text-base font-bold text-navy">
          Payment attempts for {invoice.invoiceNumber}
        </h3>
        {existingAttempts.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No online payment attempts have been started for this invoice yet.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-border">
            {existingAttempts.map((att) => (
              <div
                key={att.id}
                className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-navy">{att.reference}</span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${paymentStatusBadgeClass(att.status)}`}
                    >
                      {att.status}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-navy">
                    {formatMoney(att.currency, att.amountMinor)} · {att.provider} (
                    {att.providerAccountId})
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Created {formatDateTime(att.createdAt)}
                    {att.receiptReference ? ` · Receipt ${att.receiptReference}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`${base}/payments/${att.id}/${att.status === "failed" || att.status === "expired" || att.status === "cancelled" ? "failed" : "pending"}`}
                    className="inline-flex h-10 items-center rounded-lg border border-border bg-surface px-3.5 text-xs font-semibold text-navy hover:bg-white"
                  >
                    Open status
                  </Link>
                  {att.receiptId ? (
                    <Link
                      href={`${base}/receipts/${att.receiptId}`}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-white px-3.5 text-xs font-semibold text-navy hover:bg-surface"
                    >
                      <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                      Receipt
                    </Link>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

export function PaymentPendingView({
  portal,
  initialAttempt,
  canReconcile,
}: {
  readonly portal: "client" | "admin"
  readonly initialAttempt: PaymentAttemptView
  readonly canReconcile: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [attempt, setAttempt] = useState(initialAttempt)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const isSettling = attempt.status === "pending" || attempt.status === "processing"

  async function refreshStatus() {
    setError(null)
    setBusy(true)
    try {
      const latest = await webApiFetch<PaymentAttemptView>(`/payments/${attempt.id}`)
      setAttempt(latest)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not refresh payment status.")
    } finally {
      setBusy(false)
    }
  }

  async function handleReconcile() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const res = await webApiFetch<{
        readonly paymentAttempt: PaymentAttemptView
        readonly unmatchedExceptionOpened: boolean
      }>(`/payments/${attempt.id}/reconcile`, {
        method: "POST",
        body: JSON.stringify({}),
      })
      setAttempt(res.paymentAttempt)
      setMessage(
        res.unmatchedExceptionOpened
          ? "Provider reported capture after invoice balance changed; an unmatched_settlement exception was opened for review."
          : `Reconciled directly with ${res.paymentAttempt.provider}: status is ${res.paymentAttempt.status}.`,
      )
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not reconcile with provider.")
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (attempt.status !== "pending" && attempt.status !== "processing") {
      return
    }
    const timer = window.setInterval(() => {
      void webApiFetch<PaymentAttemptView>(`/payments/${attempt.id}`)
        .then((latest) => {
          setAttempt(latest)
          if (latest.status !== "pending" && latest.status !== "processing") {
            router.refresh()
          }
        })
        .catch(() => {
          // Leave existing state for next interval or manual refresh
        })
    }, 2500)
    return () => window.clearInterval(timer)
  }, [attempt.id, attempt.status, router])

  return (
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
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono text-xs font-semibold text-muted-foreground">
              {attempt.reference} · {attempt.provider} ({attempt.providerAccountId})
            </p>
            <h2 className="text-xl font-bold text-navy">
              {attempt.status === "succeeded"
                ? "Payment confirmed by provider"
                : isSettling
                  ? "Awaiting verified provider confirmation"
                  : `Payment ${attempt.status}`}
            </h2>
            <p className="text-sm text-muted-foreground">
              Invoice{" "}
              <Link
                href={`${base}/invoices/${attempt.invoiceId}`}
                className="font-semibold text-navy underline"
              >
                {attempt.invoiceNumber ?? attempt.invoiceId}
              </Link>{" "}
              · Amount {formatMoney(attempt.currency, attempt.amountMinor)}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold capitalize ${paymentStatusBadgeClass(attempt.status)}`}
          >
            {isSettling ? (
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            ) : attempt.status === "succeeded" ? (
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {attempt.status}
          </span>
        </div>

        {isSettling ? (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
            Redirect parameters never settle an invoice. This screen reflects the server state and
            updates only when a signed webhook or direct provider reconciliation confirms capture.
          </div>
        ) : null}

        {attempt.failureMessage ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-900">
            <strong>Provider notice:</strong> {attempt.failureMessage}
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap gap-3">
          {isSettling && attempt.checkoutUrl && portal === "client" ? (
            <a
              href={attempt.checkoutUrl}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-semibold text-white hover:opacity-95"
            >
              Open checkout window
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          ) : null}
          {attempt.receiptId ? (
            <Link
              href={`${base}/receipts/${attempt.receiptId}`}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-semibold text-white hover:opacity-95"
            >
              <Receipt className="h-4 w-4" aria-hidden="true" />
              View official receipt {attempt.receiptReference}
            </Link>
          ) : null}
          {(attempt.status === "failed" ||
            attempt.status === "expired" ||
            attempt.status === "cancelled") &&
          portal === "client" ? (
            <Link
              href={`${base}/invoices/${attempt.invoiceId}/pay`}
              className="inline-flex h-11 items-center rounded-lg bg-navy px-4 text-sm font-semibold text-white hover:opacity-95"
            >
              Retry online payment
            </Link>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={refreshStatus}
            className="inline-flex h-11 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white disabled:opacity-60"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh server state
          </button>
          {canReconcile ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleReconcile}
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-navy bg-white px-4 text-sm font-semibold text-navy hover:bg-surface disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Reconcile with provider
            </button>
          ) : null}
        </div>
      </section>

      <section className="rounded-xl border border-border bg-white p-6">
        <h3 className="text-base font-bold text-navy">Provider event log</h3>
        {attempt.events.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No provider events recorded yet.</p>
        ) : (
          <div className="mt-4 divide-y divide-border">
            {attempt.events.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-mono text-xs font-bold text-navy">
                    {ev.eventType} ({ev.status})
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {ev.provider} · Event {ev.externalEventId}
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">{formatDateTime(ev.occurredAt)}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

export function PaymentFailedView({
  portal,
  initialAttempt,
  canReconcile,
}: {
  readonly portal: "client" | "admin"
  readonly initialAttempt: PaymentAttemptView
  readonly canReconcile: boolean
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-5 text-red-950">
        <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
        <div>
          <h2 className="text-base font-bold">
            Payment attempt {initialAttempt.reference} did not complete
          </h2>
          <p className="mt-1 text-sm">
            {initialAttempt.failureMessage ??
              "The payment provider declined, cancelled, or expired this checkout session. No funds were applied to your invoice."}
          </p>
        </div>
      </div>
      <PaymentPendingView
        portal={portal}
        initialAttempt={initialAttempt}
        canReconcile={canReconcile}
      />
    </div>
  )
}

export interface RefundInvoiceOption {
  readonly id: string
  readonly invoiceNumber: string
  readonly currency: string
  readonly paymentAttemptId: string | null
  readonly paymentReference: string
  readonly refundableBalanceMinor: number
}

export function RefundsDirectoryView({
  portal,
  initialRefunds,
  canCreateRefund,
  invoicesForRefund,
  initialInvoiceId,
}: {
  readonly portal: "client" | "admin"
  readonly initialRefunds: readonly RefundRequestView[]
  readonly canCreateRefund: boolean
  readonly invoicesForRefund: readonly RefundInvoiceOption[]
  readonly initialInvoiceId?: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const idempotencyKeyRef = useRef<string | null>(null)
  const initialSelectedInvoice =
    invoicesForRefund.find((i) => i.id === initialInvoiceId) ?? invoicesForRefund[0]
  const [sourceId, setSourceId] = useState(
    initialSelectedInvoice?.paymentAttemptId ?? initialSelectedInvoice?.id ?? "",
  )
  const [amountMajor, setAmountMajor] = useState(
    initialSelectedInvoice
      ? minorToMajorInput(
          initialSelectedInvoice.currency,
          initialSelectedInvoice.refundableBalanceMinor,
        )
      : "",
  )
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedInvoice =
    invoicesForRefund.find((i) => (i.paymentAttemptId ?? i.id) === sourceId) ?? null

  async function handleCreateRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedInvoice) {
      setError("Select an eligible settled invoice.")
      return
    }
    const requestedAmountMinor = parseMajorInputToMinor(amountMajor, selectedInvoice.currency)
    if (!Number.isInteger(requestedAmountMinor) || requestedAmountMinor <= 0) {
      setError("Enter a positive refund amount.")
      return
    }
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateIdempotencyKey("refund")
    }
    setError(null)
    setBusy(true)
    try {
      const created = await webApiFetch<RefundRequestView>("/refunds", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKeyRef.current },
        body: JSON.stringify({
          invoiceId: selectedInvoice.id,
          paymentAttemptId: selectedInvoice.paymentAttemptId,
          offlineSettlement: !selectedInvoice.paymentAttemptId,
          requestedAmountMinor,
          reason: reason.trim(),
        }),
      })
      idempotencyKeyRef.current = null
      router.push(`${base}/refunds/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not submit refund request.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {canCreateRefund && invoicesForRefund.length > 0 ? (
        <form
          onSubmit={handleCreateRefund}
          className="space-y-4 rounded-xl border border-border bg-white p-6"
        >
          <div className="flex items-center gap-2">
            <RotateCcw className="h-5 w-5 text-navy" aria-hidden="true" />
            <h2 className="text-base font-bold text-navy">Request refund</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-navy">
              Invoice and original payment
              <select
                value={sourceId}
                onChange={(e) => {
                  const next = invoicesForRefund.find(
                    (inv) => (inv.paymentAttemptId ?? inv.id) === e.target.value,
                  )
                  setSourceId(e.target.value)
                  idempotencyKeyRef.current = null
                  if (next) {
                    setAmountMajor(minorToMajorInput(next.currency, next.refundableBalanceMinor))
                  }
                }}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              >
                {invoicesForRefund.map((inv) => (
                  <option
                    key={inv.paymentAttemptId ?? inv.id}
                    value={inv.paymentAttemptId ?? inv.id}
                  >
                    {inv.invoiceNumber} / {inv.paymentReference} (Refundable{" "}
                    {formatMoney(inv.currency, inv.refundableBalanceMinor)})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-semibold text-navy">
              Requested amount ({selectedInvoice?.currency ?? "USD"})
              <input
                type="number"
                step={selectedInvoice ? getCurrencyMajorStep(selectedInvoice.currency) : "0.01"}
                min="0"
                required
                value={amountMajor}
                onChange={(e) => setAmountMajor(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
          </div>
          <label className="block text-sm font-semibold text-navy">
            Reason for refund
            <textarea
              required
              minLength={5}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain duplicate charge, over-collection, or cancelled service."
              className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-11 items-center rounded-lg bg-navy px-5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            {busy ? "Submitting..." : "Submit refund request"}
          </button>
        </form>
      ) : null}

      {initialRefunds.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-white p-8 text-center">
          <RotateCcw className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <h2 className="mt-3 text-base font-bold text-navy">No refund requests</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Customer refund requests and dual-approved finance disbursements appear here.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="divide-y divide-border">
            {initialRefunds.map((rf) => (
              <div
                key={rf.id}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-navy">{rf.reference}</span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${refundStatusBadgeClass(rf.status)}`}
                    >
                      {rf.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-navy">
                    {rf.companyName ?? "Customer"} · Invoice {rf.invoiceNumber ?? rf.invoiceId}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Requested {formatMoney(rf.currency, rf.requestedAmountMinor)}
                    {rf.approvedAmountMinor > 0
                      ? ` · Approved ${formatMoney(rf.currency, rf.approvedAmountMinor)}`
                      : ""}
                    {rf.refundedMinor > 0
                      ? ` · Refunded ${formatMoney(rf.currency, rf.refundedMinor)}`
                      : ""}
                  </p>
                </div>
                <Link
                  href={`${base}/refunds/${rf.id}`}
                  className="inline-flex h-11 shrink-0 items-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
                >
                  Open refund
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function RefundDetailView({
  portal,
  initialRefund,
  canManageFinance,
  currentActorId,
}: {
  readonly portal: "client" | "admin"
  readonly initialRefund: RefundRequestView
  readonly canManageFinance: boolean
  readonly currentActorId: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const approveKeyRef = useRef<string | null>(null)
  const [refund, setRefund] = useState(initialRefund)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const [prepareMajor, setPrepareMajor] = useState(
    minorToMajorInput(
      initialRefund.currency,
      initialRefund.approvedAmountMinor > 0
        ? initialRefund.approvedAmountMinor
        : initialRefund.requestedAmountMinor,
    ),
  )
  const [prepareNote, setPrepareNote] = useState("")
  const [approvalNote, setApprovalNote] = useState("")
  const [providerRefundId, setProviderRefundId] = useState("")
  const needsReference = refund.transactions.some(
    (t) => t.status === "pending" && !t.providerRefundId,
  )
  const [declineNote, setDeclineNote] = useState("")

  const preparedByCurrentUser = Boolean(
    refund.preparedById && refund.preparedById === currentActorId,
  )
  const canPrepare =
    canManageFinance && (refund.status === "requested" || refund.status === "under_review")
  const canApprove =
    canManageFinance &&
    refund.status === "under_review" &&
    Boolean(refund.preparedById) &&
    !preparedByCurrentUser
  const canDecline =
    canManageFinance &&
    refund.status !== "succeeded" &&
    refund.status !== "declined" &&
    refund.status !== "processing"
  const canReconcile = canManageFinance && refund.status === "processing"

  async function handlePrepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    const approvedAmountMinor = parseMajorInputToMinor(prepareMajor, refund.currency)
    if (!Number.isInteger(approvedAmountMinor) || approvedAmountMinor <= 0) {
      setError("Enter a positive approved refund amount.")
      return
    }
    setBusy(true)
    try {
      const updated = await webApiFetch<RefundRequestView>(`/refunds/${refund.id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          action: "prepare",
          approvedAmountMinor,
          decisionNote: prepareNote.trim(),
        }),
      })
      setRefund(updated)
      setMessage(
        `Prepared ${formatMoney(updated.currency, updated.approvedAmountMinor)} refund. A second finance lead must approve execution.`,
      )
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not prepare refund.")
    } finally {
      setBusy(false)
    }
  }

  async function handleApprove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    if (!approveKeyRef.current) {
      approveKeyRef.current = generateIdempotencyKey("refund-approve")
    }
    setBusy(true)
    try {
      const updated = await webApiFetch<RefundRequestView>(`/refunds/${refund.id}/decision`, {
        method: "POST",
        headers: { "Idempotency-Key": approveKeyRef.current },
        body: JSON.stringify({
          action: "approve",
          expectedApprovedAmountMinor: refund.approvedAmountMinor,
          decisionNote: approvalNote.trim(),
        }),
      })
      approveKeyRef.current = null
      setRefund(updated)
      setMessage(`Refund ${updated.reference} status is now ${updated.status}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not approve refund.")
    } finally {
      setBusy(false)
    }
  }

  async function handleDecline(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<RefundRequestView>(`/refunds/${refund.id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          action: "decline",
          decisionNote: declineNote.trim(),
        }),
      })
      setRefund(updated)
      setMessage(`Declined refund request ${updated.reference}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not decline refund.")
    } finally {
      setBusy(false)
    }
  }

  async function handleReconcile() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<RefundRequestView>(`/refunds/${refund.id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          action: "reconcile",
          providerRefundId: needsReference ? providerRefundId.trim() : undefined,
        }),
      })
      setRefund(updated)
      setMessage(`Reconciled refund status: ${updated.status}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not reconcile refund.")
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
                {refund.reference} · Invoice{" "}
                <Link href={`${base}/invoices/${refund.invoiceId}`} className="underline">
                  {refund.invoiceNumber ?? refund.invoiceId}
                </Link>
              </p>
              <h2 className="mt-1 text-xl font-bold text-navy">
                {refund.companyName ?? "Customer"}
              </h2>
            </div>
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold capitalize ${refundStatusBadgeClass(refund.status)}`}
            >
              {refund.status.replace(/_/g, " ")}
            </span>
          </div>

          <dl className="mt-5 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Requested
              </dt>
              <dd className="mt-1 text-base font-bold text-navy">
                {formatMoney(refund.currency, refund.requestedAmountMinor)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Prepared amount
              </dt>
              <dd className="mt-1 text-base font-bold text-navy">
                {refund.approvedAmountMinor > 0
                  ? formatMoney(refund.currency, refund.approvedAmountMinor)
                  : "Pending"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Refunded
              </dt>
              <dd className="mt-1 text-base font-bold text-emerald-800">
                {formatMoney(refund.currency, refund.refundedMinor)}
              </dd>
            </div>
          </dl>

          <div className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
            <p className="font-semibold text-navy">Reason</p>
            <p className="text-muted-foreground">{refund.reason}</p>
            {refund.decisionNote ? (
              <p className="text-xs text-muted-foreground">
                <strong>Finance note:</strong> {refund.decisionNote}
              </p>
            ) : null}
          </div>
        </section>

        <section className="rounded-xl border border-border bg-white p-6">
          <h3 className="text-base font-bold text-navy">Provider refund transactions</h3>
          {refund.transactions.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              No provider refund disbursement executed yet.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-border">
              {refund.transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-mono text-xs font-bold text-navy">
                      {tx.reference} · {formatMoney(tx.currency, tx.amountMinor)} ({tx.status})
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {tx.provider} ({tx.providerAccountId})
                      {tx.providerRefundId ? ` · Provider ref ${tx.providerRefundId}` : ""}
                    </p>
                    {tx.failureMessage ? (
                      <p className="text-xs text-red-800">{tx.failureMessage}</p>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(tx.settledAt ?? tx.createdAt)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <aside aria-label="Refund actions" className="space-y-6">
        {canManageFinance && preparedByCurrentUser && refund.status === "under_review" ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-xs text-amber-950">
            <p className="font-bold">Two-person approval enforced</p>
            <p className="mt-1">
              You prepared this refund amount. A different finance lead must sign in to approve and
              execute disbursement.
            </p>
          </div>
        ) : null}

        {canApprove ? (
          <form
            onSubmit={handleApprove}
            className="space-y-4 rounded-xl border border-emerald-200 bg-white p-5"
          >
            <h3 className="text-base font-bold text-navy">Approve &amp; execute refund</h3>
            <p className="text-xs text-muted-foreground">
              Locked amount:{" "}
              <strong>{formatMoney(refund.currency, refund.approvedAmountMinor)}</strong>. Distinct
              second finance approver check is enforced on the server.
            </p>
            <label className="block text-sm font-semibold text-navy">
              Approval note
              <textarea
                required
                minLength={3}
                rows={2}
                value={approvalNote}
                onChange={(e) => setApprovalNote(e.target.value)}
                placeholder="Verified customer overpayment and ledger balance."
                className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              {busy
                ? "Executing..."
                : `Approve refund ${formatMoney(refund.currency, refund.approvedAmountMinor)}`}
            </button>
          </form>
        ) : null}

        {canPrepare ? (
          <form
            onSubmit={handlePrepare}
            className="space-y-4 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-base font-bold text-navy">Prepare refund amount</h3>
            <label className="block text-sm font-semibold text-navy">
              Approved amount ({refund.currency})
              <input
                type="number"
                step={getCurrencyMajorStep(refund.currency)}
                min="0"
                required
                value={prepareMajor}
                onChange={(e) => setPrepareMajor(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Preparation note
              <textarea
                required
                minLength={3}
                rows={2}
                value={prepareNote}
                onChange={(e) => setPrepareNote(e.target.value)}
                placeholder="Confirmed eligible settlement for refund review."
                className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-navy px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              Prepare for second approval
            </button>
          </form>
        ) : null}

        {canReconcile ? (
          <div className="space-y-3 rounded-xl border border-border bg-white p-5">
            <h3 className="text-base font-bold text-navy">Reconcile provider refund</h3>
            {needsReference && (
              <label className="block text-sm font-semibold text-navy">
                Provider refund reference
                <input
                  value={providerRefundId}
                  onChange={(event) => setProviderRefundId(event.target.value)}
                  className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
                />
                <span className="mt-1 block text-xs font-normal">
                  Use the reference from the original merchant account. Verification will not issue
                  another refund.
                </span>
              </label>
            )}
            <button
              type="button"
              disabled={busy || (needsReference && !providerRefundId.trim())}
              onClick={handleReconcile}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-navy bg-surface px-4 text-sm font-semibold text-navy"
            >
              Reconcile with provider
            </button>
          </div>
        ) : null}

        {canDecline ? (
          <form
            onSubmit={handleDecline}
            className="space-y-4 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-base font-bold text-navy">Decline refund request</h3>
            <label className="block text-sm font-semibold text-navy">
              Decline reason
              <textarea
                required
                minLength={3}
                rows={2}
                value={declineNote}
                onChange={(e) => setDeclineNote(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-red-300 bg-red-50 px-4 text-sm font-semibold text-red-900"
            >
              Decline refund
            </button>
          </form>
        ) : null}
      </aside>
    </div>
  )
}
