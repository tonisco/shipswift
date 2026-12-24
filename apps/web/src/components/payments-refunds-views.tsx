"use client"

import { zodResolver } from "@hookform/resolvers/zod"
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
import { useEffect, useRef, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { FormSelectField, FormTextareaField, FormTextField } from "@/components/ui/form-field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  formatMinorAmount,
  getCurrencyMajorStep,
  minorToMajorInput,
  parseMajorInputToMinor,
} from "@/contracts/money"
import { WebApiError, webApiFetch, webApiFetchPaged } from "@/lib/client-api"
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

const checkoutFormSchema = z.object({
  amountMajor: z.string().min(1, "Enter a positive payment amount."),
})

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
  const [error, setError] = useState<string | null>(null)
  const [createdAttempt, setCreatedAttempt] = useState<PaymentAttemptView | null>(null)

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<z.input<typeof checkoutFormSchema>, unknown, z.output<typeof checkoutFormSchema>>({
    resolver: zodResolver(checkoutFormSchema),
    defaultValues: {
      amountMajor: minorToMajorInput(invoice.currency, invoice.remainingBalanceMinor),
    },
  })

  const isPayable =
    (invoice.status === "issued" || invoice.status === "partially_paid") &&
    invoice.remainingBalanceMinor > 0
  const canStartCheckout = portal === "client" && isPayable && paymentProviderEnabled

  async function handleStartCheckout(values: z.output<typeof checkoutFormSchema>) {
    setError(null)

    const amountMinor = parseMajorInputToMinor(values.amountMajor, invoice.currency)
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
    }
  }

  return (
    <div className="flex flex-col gap-6">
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
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-5 text-sm text-amber-950">
            <p className="font-bold">Online card checkout is not configured ({providerLabel})</p>
            <p className="mt-1">
              Use bank transfer or verified settlement via finance until an online gateway provider
              is configured on the server.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {portal === "admin" ? (
        <Card>
          <CardContent className="p-5 text-sm text-muted-foreground">
            Finance and operations users monitor and reconcile customer checkout attempts here.
            Customer payers launch hosted checkout from the client portal.
          </CardContent>
        </Card>
      ) : null}

      {createdAttempt ? (
        <Card className="border-emerald-200 bg-emerald-50">
          <CardContent className="flex flex-col gap-4 p-6">
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
              <div>
                <h3 className="text-base font-bold text-emerald-950">
                  Checkout session {createdAttempt.reference}{" "}
                  {createdAttempt.checkoutUrl ? "created" : "awaiting confirmation"}
                </h3>
                <p className="mt-1 text-sm text-emerald-900">
                  Amount:{" "}
                  <strong>
                    {formatMoney(createdAttempt.currency, createdAttempt.amountMinor)}
                  </strong>{" "}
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
          </CardContent>
        </Card>
      ) : null}

      {canStartCheckout ? (
        <Card>
          <CardContent className="p-6">
            <form
              onSubmit={(event) => void handleSubmit(handleStartCheckout)(event)}
              className="flex flex-col gap-4"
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
                <FormTextField
                  control={control}
                  name="amountMajor"
                  type="number"
                  step={getCurrencyMajorStep(invoice.currency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Payment amount (${invoice.currency})`}
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
                <div className="flex items-end">
                  <Button
                    type="submit"
                    variant="navy"
                    disabled={isSubmitting}
                    className="h-11 w-full gap-2 px-5 text-sm font-semibold"
                  >
                    {isSubmitting ? "Creating session..." : "Proceed to secure checkout"}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardContent className="p-6">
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
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-navy">{att.reference}</span>
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold capitalize ${paymentStatusBadgeClass(att.status)}`}
                      >
                        {att.status}
                      </Badge>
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
        </CardContent>
      </Card>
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
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={refreshStatus}
            className="h-11 gap-2 bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh server state
          </Button>
          {canReconcile ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={handleReconcile}
              className="h-11 gap-2 border-navy bg-white px-4 text-sm font-semibold text-navy hover:bg-surface"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Reconcile with provider
            </Button>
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

const createRefundFormSchema = z.object({
  sourceId: z.string().min(1, "Select an eligible settled invoice."),
  amountMajor: z.string().min(1, "Enter a refund amount."),
  reason: z.string().trim().min(5, "Explain the reason for this refund.").max(2000),
})

export function RefundsDirectoryView({
  portal,
  initialRefunds,
  initialNextCursor = null,
  canCreateRefund,
  invoicesForRefund,
  initialInvoiceId,
}: {
  readonly portal: "client" | "admin"
  readonly initialRefunds: readonly RefundRequestView[]
  readonly initialNextCursor?: string | null
  readonly canCreateRefund: boolean
  readonly invoicesForRefund: readonly RefundInvoiceOption[]
  readonly initialInvoiceId?: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const idempotencyKeyRef = useRef<{ fingerprint: string; key: string } | null>(null)
  const initialSelectedInvoice =
    invoicesForRefund.find((i) => i.id === initialInvoiceId) ?? invoicesForRefund[0]
  const [prevInitialRefunds, setPrevInitialRefunds] = useState(initialRefunds)
  const [refunds, setRefunds] = useState(initialRefunds)
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (prevInitialRefunds !== initialRefunds) {
    setPrevInitialRefunds(initialRefunds)
    setRefunds(initialRefunds)
    setNextCursor(initialNextCursor)
  }

  async function handleLoadMoreRefunds() {
    if (!nextCursor) return
    setLoadingMore(true)
    setError(null)
    try {
      const params = new URLSearchParams({ cursor: nextCursor, limit: "50" })
      const page = await webApiFetchPaged<readonly RefundRequestView[]>(
        `/refunds?${params.toString()}`,
      )
      setRefunds((prev) => [...prev, ...page.data])
      setNextCursor(page.page.nextCursor)
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not load more refunds.")
    } finally {
      setLoadingMore(false)
    }
  }

  const {
    control,
    handleSubmit,
    setValue,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof createRefundFormSchema>,
    unknown,
    z.output<typeof createRefundFormSchema>
  >({
    resolver: zodResolver(createRefundFormSchema),
    defaultValues: {
      sourceId: initialSelectedInvoice?.paymentAttemptId ?? initialSelectedInvoice?.id ?? "",
      amountMajor: initialSelectedInvoice
        ? minorToMajorInput(
            initialSelectedInvoice.currency,
            initialSelectedInvoice.refundableBalanceMinor,
          )
        : "",
      reason: "",
    },
  })

  const watchedSourceId = useWatch({ control, name: "sourceId" }) ?? ""
  const prevSourceIdRef = useRef(watchedSourceId)

  useEffect(() => {
    if (prevSourceIdRef.current !== watchedSourceId) {
      prevSourceIdRef.current = watchedSourceId
      idempotencyKeyRef.current = null
      const next = invoicesForRefund.find(
        (inv) => (inv.paymentAttemptId ?? inv.id) === watchedSourceId,
      )
      if (next) {
        setValue("amountMajor", minorToMajorInput(next.currency, next.refundableBalanceMinor))
      }
    }
  }, [watchedSourceId, invoicesForRefund, setValue])

  const selectedInvoice =
    invoicesForRefund.find((i) => (i.paymentAttemptId ?? i.id) === watchedSourceId) ?? null

  async function handleCreateRefund(values: z.output<typeof createRefundFormSchema>) {
    const invoiceMatch =
      invoicesForRefund.find((i) => (i.paymentAttemptId ?? i.id) === values.sourceId) ?? null
    if (!invoiceMatch) {
      setError("Select an eligible settled invoice.")
      return
    }
    const requestedAmountMinor = parseMajorInputToMinor(values.amountMajor, invoiceMatch.currency)
    if (!Number.isInteger(requestedAmountMinor) || requestedAmountMinor <= 0) {
      setError("Enter a positive refund amount.")
      return
    }
    const payload = {
      invoiceId: invoiceMatch.id,
      paymentAttemptId: invoiceMatch.paymentAttemptId,
      offlineSettlement: !invoiceMatch.paymentAttemptId,
      requestedAmountMinor,
      reason: values.reason.trim(),
    }
    const fingerprint = JSON.stringify(payload)
    if (!idempotencyKeyRef.current || idempotencyKeyRef.current.fingerprint !== fingerprint) {
      idempotencyKeyRef.current = { fingerprint, key: generateIdempotencyKey("refund") }
    }
    setError(null)
    try {
      const created = await webApiFetch<RefundRequestView>("/refunds", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKeyRef.current.key },
        body: fingerprint,
      })
      idempotencyKeyRef.current = null
      router.push(`${base}/refunds/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not submit refund request.")
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {canCreateRefund && invoicesForRefund.length > 0 ? (
        <Card>
          <CardContent className="p-6">
            <form
              onSubmit={(event) => void handleSubmit(handleCreateRefund)(event)}
              className="flex flex-col gap-4"
            >
              <div className="flex items-center gap-2">
                <RotateCcw className="h-5 w-5 text-navy" aria-hidden="true" />
                <h2 className="text-base font-bold text-navy">Request refund</h2>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormSelectField
                  control={control}
                  name="sourceId"
                  label="Invoice and original payment"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                  options={invoicesForRefund.map((inv) => ({
                    value: inv.paymentAttemptId ?? inv.id,
                    label: `${inv.invoiceNumber} / ${inv.paymentReference} (Refundable ${formatMoney(inv.currency, inv.refundableBalanceMinor)})`,
                  }))}
                />
                <FormTextField
                  control={control}
                  name="amountMajor"
                  type="number"
                  step={selectedInvoice ? getCurrencyMajorStep(selectedInvoice.currency) : "0.01"}
                  min="0"
                  valueAsNumber={false}
                  label={`Requested amount (${selectedInvoice?.currency ?? "USD"})`}
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
              </div>
              <FormTextareaField
                control={control}
                name="reason"
                required
                rows={2}
                label="Reason for refund"
                placeholder="Explain duplicate charge, over-collection, or cancelled service."
                labelClassName="text-sm font-semibold text-navy"
                className="bg-surface"
              />
              <div>
                <Button
                  type="submit"
                  variant="navy"
                  disabled={isSubmitting}
                  className="h-11 px-5 text-sm font-semibold"
                >
                  {isSubmitting ? "Submitting..." : "Submit refund request"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {refunds.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="p-8 text-center">
            <RotateCcw className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No refund requests</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Customer refund requests and dual-approved finance disbursements appear here.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y divide-border">
            {refunds.map((rf) => (
              <div
                key={rf.id}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-navy">{rf.reference}</span>
                    <Badge
                      variant="outline"
                      className={`text-xs font-semibold capitalize ${refundStatusBadgeClass(rf.status)}`}
                    >
                      {rf.status.replace(/_/g, " ")}
                    </Badge>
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
          {nextCursor ? (
            <div className="border-t border-border p-4">
              <Button
                type="button"
                variant="outline"
                disabled={loadingMore}
                onClick={handleLoadMoreRefunds}
                className="h-10 px-4 text-xs font-semibold text-navy"
              >
                {loadingMore ? "Loading..." : "Load more"}
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  )
}

const refundPrepareFormSchema = z.object({
  prepareMajor: z.string().min(1, "Enter approved amount."),
  prepareNote: z.string().trim().min(3, "Enter a preparation note.").max(1000),
})

const refundApproveFormSchema = z.object({
  approvalNote: z.string().trim().min(3, "Enter an approval note.").max(1000),
})

const refundDeclineFormSchema = z.object({
  declineNote: z.string().trim().min(3, "Enter a decline reason.").max(1000),
})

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
  const approveKeyRef = useRef<{ fingerprint: string; key: string } | null>(null)
  const [refund, setRefund] = useState(initialRefund)
  const [reconcileBusy, setReconcileBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [providerRefundId, setProviderRefundId] = useState("")
  const needsReference = refund.transactions.some(
    (t) => t.status === "pending" && !t.providerRefundId,
  )

  const prepareForm = useForm<
    z.input<typeof refundPrepareFormSchema>,
    unknown,
    z.output<typeof refundPrepareFormSchema>
  >({
    resolver: zodResolver(refundPrepareFormSchema),
    defaultValues: {
      prepareMajor: minorToMajorInput(
        initialRefund.currency,
        initialRefund.approvedAmountMinor > 0
          ? initialRefund.approvedAmountMinor
          : initialRefund.requestedAmountMinor,
      ),
      prepareNote: "",
    },
  })

  const approveForm = useForm<
    z.input<typeof refundApproveFormSchema>,
    unknown,
    z.output<typeof refundApproveFormSchema>
  >({
    resolver: zodResolver(refundApproveFormSchema),
    defaultValues: { approvalNote: "" },
  })

  const declineForm = useForm<
    z.input<typeof refundDeclineFormSchema>,
    unknown,
    z.output<typeof refundDeclineFormSchema>
  >({
    resolver: zodResolver(refundDeclineFormSchema),
    defaultValues: { declineNote: "" },
  })

  const busy =
    reconcileBusy ||
    prepareForm.formState.isSubmitting ||
    approveForm.formState.isSubmitting ||
    declineForm.formState.isSubmitting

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

  async function handlePrepare(values: z.output<typeof refundPrepareFormSchema>) {
    setError(null)
    setMessage(null)
    const approvedAmountMinor = parseMajorInputToMinor(values.prepareMajor, refund.currency)
    if (!Number.isInteger(approvedAmountMinor) || approvedAmountMinor <= 0) {
      setError("Enter a positive approved refund amount.")
      return
    }
    try {
      const updated = await webApiFetch<RefundRequestView>(`/refunds/${refund.id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          action: "prepare",
          approvedAmountMinor,
          decisionNote: values.prepareNote.trim(),
        }),
      })
      setRefund(updated)
      setMessage(
        `Prepared ${formatMoney(updated.currency, updated.approvedAmountMinor)} refund. A second finance lead must approve execution.`,
      )
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not prepare refund.")
    }
  }

  async function handleApprove(values: z.output<typeof refundApproveFormSchema>) {
    setError(null)
    setMessage(null)
    const fingerprint = JSON.stringify({
      action: "approve",
      expectedApprovedAmountMinor: refund.approvedAmountMinor,
      decisionNote: values.approvalNote.trim(),
    })
    if (!approveKeyRef.current || approveKeyRef.current.fingerprint !== fingerprint) {
      approveKeyRef.current = {
        fingerprint,
        key: generateIdempotencyKey("refund-approve"),
      }
    }
    try {
      const updated = await webApiFetch<RefundRequestView>(`/refunds/${refund.id}/decision`, {
        method: "POST",
        headers: { "Idempotency-Key": approveKeyRef.current.key },
        body: fingerprint,
      })
      approveKeyRef.current = null
      setRefund(updated)
      setMessage(`Refund ${updated.reference} status is now ${updated.status}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not approve refund.")
    }
  }

  async function handleDecline(values: z.output<typeof refundDeclineFormSchema>) {
    setError(null)
    setMessage(null)
    try {
      const updated = await webApiFetch<RefundRequestView>(`/refunds/${refund.id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          action: "decline",
          decisionNote: values.declineNote.trim(),
        }),
      })
      setRefund(updated)
      setMessage(`Declined refund request ${updated.reference}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not decline refund.")
    }
  }

  async function handleReconcile() {
    setError(null)
    setMessage(null)
    setReconcileBusy(true)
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
      setReconcileBusy(false)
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
                  {refund.reference} · Invoice{" "}
                  <Link href={`${base}/invoices/${refund.invoiceId}`} className="underline">
                    {refund.invoiceNumber ?? refund.invoiceId}
                  </Link>
                </p>
                <h2 className="mt-1 text-xl font-bold text-navy">
                  {refund.companyName ?? "Customer"}
                </h2>
              </div>
              <Badge
                variant="outline"
                className={`px-3 py-1 text-xs font-semibold capitalize ${refundStatusBadgeClass(refund.status)}`}
              >
                {refund.status.replace(/_/g, " ")}
              </Badge>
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

            <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-sm">
              <p className="font-semibold text-navy">Reason</p>
              <p className="text-muted-foreground">{refund.reason}</p>
              {refund.decisionNote ? (
                <p className="text-xs text-muted-foreground">
                  <strong>Finance note:</strong> {refund.decisionNote}
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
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
          </CardContent>
        </Card>
      </div>

      <aside aria-label="Refund actions" className="flex flex-col gap-6">
        {canManageFinance && preparedByCurrentUser && refund.status === "under_review" ? (
          <Card className="border-amber-200 bg-amber-50">
            <CardContent className="p-5 text-xs text-amber-950">
              <p className="font-bold">Two-person approval enforced</p>
              <p className="mt-1">
                You prepared this refund amount. A different finance lead must sign in to approve
                and execute disbursement.
              </p>
            </CardContent>
          </Card>
        ) : null}

        {canApprove ? (
          <Card className="border-emerald-200">
            <CardContent className="p-5">
              <form
                onSubmit={(event) => void approveForm.handleSubmit(handleApprove)(event)}
                className="flex flex-col gap-4"
              >
                <h3 className="text-base font-bold text-navy">Approve &amp; execute refund</h3>
                <p className="text-xs text-muted-foreground">
                  Locked amount:{" "}
                  <strong>{formatMoney(refund.currency, refund.approvedAmountMinor)}</strong>.
                  Distinct second finance approver check is enforced on the server.
                </p>
                <FormTextareaField
                  control={approveForm.control}
                  name="approvalNote"
                  required
                  rows={2}
                  label="Approval note"
                  placeholder="Verified customer overpayment and ledger balance."
                  labelClassName="text-sm font-semibold text-navy"
                  className="bg-surface"
                />
                <Button
                  type="submit"
                  disabled={busy}
                  className="h-11 w-full bg-emerald-700 text-sm font-semibold text-white hover:bg-emerald-800"
                >
                  {busy
                    ? "Executing..."
                    : `Approve refund ${formatMoney(refund.currency, refund.approvedAmountMinor)}`}
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        {canPrepare ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={prepareForm.handleSubmit(handlePrepare)}
                className="flex flex-col gap-4"
              >
                <h3 className="text-base font-bold text-navy">Prepare refund amount</h3>
                <FormTextField
                  control={prepareForm.control}
                  name="prepareMajor"
                  type="number"
                  step={getCurrencyMajorStep(refund.currency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Approved amount (${refund.currency})`}
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
                <FormTextareaField
                  control={prepareForm.control}
                  name="prepareNote"
                  required
                  rows={2}
                  label="Preparation note"
                  placeholder="Confirmed eligible settlement for refund review."
                  labelClassName="text-sm font-semibold text-navy"
                  className="bg-surface"
                />
                <Button
                  type="submit"
                  variant="navy"
                  disabled={busy}
                  className="h-11 w-full text-sm font-semibold"
                >
                  Prepare for second approval
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        {canReconcile ? (
          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              <h3 className="text-base font-bold text-navy">Reconcile provider refund</h3>
              {needsReference ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="provider-refund-id" className="text-sm font-semibold text-navy">
                    Provider refund reference
                  </Label>
                  <Input
                    id="provider-refund-id"
                    value={providerRefundId}
                    onChange={(event) => setProviderRefundId(event.target.value)}
                    className="h-11 bg-surface"
                  />
                  <span className="text-xs font-normal text-muted-foreground">
                    Use the reference from the original merchant account. Verification will not
                    issue another refund.
                  </span>
                </div>
              ) : null}
              <Button
                type="button"
                variant="outline"
                disabled={busy || (needsReference && !providerRefundId.trim())}
                onClick={handleReconcile}
                className="h-11 w-full border-navy bg-surface text-sm font-semibold text-navy"
              >
                Reconcile with provider
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {canDecline ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={declineForm.handleSubmit(handleDecline)}
                className="flex flex-col gap-4"
              >
                <h3 className="text-base font-bold text-navy">Decline refund request</h3>
                <FormTextareaField
                  control={declineForm.control}
                  name="declineNote"
                  required
                  rows={2}
                  label="Decline reason"
                  labelClassName="text-sm font-semibold text-navy"
                  className="bg-surface"
                />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={busy}
                  className="h-11 w-full border-red-300 bg-red-50 text-sm font-semibold text-red-900 hover:bg-red-100"
                >
                  Decline refund
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}
      </aside>
    </div>
  )
}
