"use client"

import { zodResolver } from "@hookform/resolvers/zod"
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
import { useEffect, useRef, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { FormSelectField, FormTextareaField, FormTextField } from "@/components/ui/form-field"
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
import { WebApiError, webApiFetch, webApiFetchPaged } from "@/lib/client-api"
import type {
  InvoiceView,
  PaymentAttemptView,
  ReceiptView,
  RefundRequestView,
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

const invoiceFiltersSchema = z.object({
  search: z.string(),
  status: z.string(),
})

const createInvoiceFormSchema = z.object({
  companyId: z.string().min(1, "Select a customer company."),
  shipmentId: z.string(),
  dueDate: z.string().trim().min(8, "Select a due date."),
  currency: z
    .string()
    .trim()
    .length(3, "Use a 3-letter ISO currency code.")
    .transform((v) => v.toUpperCase()),
  description: z.string().trim().min(2, "Enter a charge description.").max(200),
  customerAmountMajor: z.string().min(1, "Enter a customer charge amount."),
  carrierCostMajor: z.string(),
  notes: z.string().max(1000),
})

export function InvoicesDirectoryView({
  portal,
  initialInvoices,
  initialNextCursor = null,
  initialQuery,
  initialStatus,
  canCreateInvoice,
  companies,
  shipments,
  defaultDueDate,
}: {
  readonly portal: "client" | "admin"
  readonly initialInvoices: readonly InvoiceView[]
  readonly initialNextCursor?: string | null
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

  const [showCreate, setShowCreate] = useState(false)
  const [prevInitialInvoices, setPrevInitialInvoices] = useState(initialInvoices)
  const [invoices, setInvoices] = useState(initialInvoices)
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (prevInitialInvoices !== initialInvoices) {
    setPrevInitialInvoices(initialInvoices)
    setInvoices(initialInvoices)
    setNextCursor(initialNextCursor)
  }

  const filterForm = useForm<
    z.input<typeof invoiceFiltersSchema>,
    unknown,
    z.output<typeof invoiceFiltersSchema>
  >({
    resolver: zodResolver(invoiceFiltersSchema),
    defaultValues: {
      search: initialQuery ?? "",
      status: initialStatus ?? "",
    },
  })

  const createForm = useForm<
    z.input<typeof createInvoiceFormSchema>,
    unknown,
    z.output<typeof createInvoiceFormSchema>
  >({
    resolver: zodResolver(createInvoiceFormSchema),
    defaultValues: {
      companyId: companies[0]?.id ?? "",
      shipmentId: "",
      dueDate: defaultDueDate,
      currency: "USD",
      description: "Freight linehaul and origin handling",
      customerAmountMajor: "1000.00",
      carrierCostMajor: "700.00",
      notes: "",
    },
  })

  const watchedCompanyId = useWatch({ control: createForm.control, name: "companyId" }) ?? ""
  const watchedCurrency = (
    useWatch({ control: createForm.control, name: "currency" }) ?? "USD"
  ).toUpperCase()
  const prevCompanyRef = useRef(watchedCompanyId)

  useEffect(() => {
    if (prevCompanyRef.current !== watchedCompanyId) {
      prevCompanyRef.current = watchedCompanyId
      createForm.setValue("shipmentId", "")
    }
  }, [watchedCompanyId, createForm])

  function applyFilters(values: z.output<typeof invoiceFiltersSchema>) {
    const params = new URLSearchParams()
    if (values.search.trim()) params.set("q", values.search.trim())
    if (values.status) params.set("status", values.status)
    const qs = params.toString()
    router.push(`${base}/invoices${qs ? `?${qs}` : ""}`)
  }

  async function handleLoadMore() {
    if (!nextCursor) return
    setLoadingMore(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (initialQuery?.trim()) params.set("q", initialQuery.trim())
      if (initialStatus?.trim()) params.set("status", initialStatus.trim())
      params.set("cursor", nextCursor)
      params.set("limit", "50")
      const page = await webApiFetchPaged<readonly InvoiceView[]>(`/invoices?${params.toString()}`)
      setInvoices((prev) => [...prev, ...page.data])
      setNextCursor(page.page.nextCursor)
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Could not load more invoices.")
    } finally {
      setLoadingMore(false)
    }
  }

  async function handleCreateInvoice(values: z.output<typeof createInvoiceFormSchema>) {
    setError(null)
    const chargeMinor = parseMajorToMinor(values.customerAmountMajor, values.currency)
    const costMinor = values.carrierCostMajor.trim()
      ? parseMajorToMinor(values.carrierCostMajor, values.currency)
      : 0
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

    try {
      const lines = [
        {
          kind: "customer_charge" as const,
          description: values.description.trim(),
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
          companyId: values.companyId,
          ...(values.shipmentId ? { shipmentId: values.shipmentId } : {}),
          currency: values.currency,
          dueDate: values.dueDate,
          notes: values.notes.trim() || null,
          estimatedCarrierCostMinor: costMinor,
          lines,
        }),
      })
      idempotencyRef.current = null
      router.push(`${base}/invoices/${created.id}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to create draft invoice.")
    }
  }

  const companyShipments = watchedCompanyId
    ? shipments.filter((s) => s.companyId === watchedCompanyId)
    : shipments

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <form
            onSubmit={filterForm.handleSubmit(applyFilters)}
            className="grid flex-1 gap-3 sm:grid-cols-3"
          >
            <FormTextField
              control={filterForm.control}
              name="search"
              label="Search"
              placeholder="Invoice number or company"
              labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
              className="h-11 bg-surface"
            />
            <FormSelectField
              control={filterForm.control}
              name="status"
              label="Status"
              labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
              className="h-11 bg-surface"
              options={[
                { value: "", label: "All statuses" },
                ...INVOICE_STATUSES.map((s) => ({
                  value: s,
                  label: s.replace(/_/g, " "),
                })),
              ]}
            />
            <div className="flex items-end">
              <Button
                type="submit"
                variant="outline"
                className="h-11 w-full bg-white text-sm font-semibold text-navy hover:bg-surface"
              >
                Filter
              </Button>
            </div>
          </form>

          {canCreateInvoice ? (
            <Button
              type="button"
              onClick={() => setShowCreate((prev) => !prev)}
              className="h-11 shrink-0 gap-2 px-4 text-sm font-semibold text-navy-deep"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {showCreate ? "Hide invoice form" : "New draft invoice"}
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {canCreateInvoice && showCreate ? (
        <Card>
          <CardContent className="p-6">
            <form
              onSubmit={(event) => void createForm.handleSubmit(handleCreateInvoice)(event)}
              className="flex flex-col gap-4"
            >
              <h2 className="text-lg font-bold text-navy">Create draft invoice (Finance only)</h2>
              {error ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
                  {error}
                </div>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-3">
                <FormSelectField
                  control={createForm.control}
                  name="companyId"
                  label="Customer company"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                  options={companies.map((c) => ({ value: c.id, label: c.name }))}
                />
                <FormSelectField
                  control={createForm.control}
                  name="shipmentId"
                  label="Linked shipment (optional)"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                  options={[
                    { value: "", label: "None" },
                    ...companyShipments.map((s) => ({ value: s.id, label: s.reference })),
                  ]}
                />
                <FormTextField
                  control={createForm.control}
                  name="dueDate"
                  type="date"
                  label="Due date"
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-4">
                <FormTextField
                  control={createForm.control}
                  name="description"
                  label="Charge description"
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  containerClassName="sm:col-span-2"
                  className="h-11 bg-surface"
                />
                <FormTextField
                  control={createForm.control}
                  name="customerAmountMajor"
                  type="number"
                  step={getCurrencyMajorStep(watchedCurrency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Customer amount (${watchedCurrency})`}
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
                <FormTextField
                  control={createForm.control}
                  name="carrierCostMajor"
                  type="number"
                  step={getCurrencyMajorStep(watchedCurrency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Carrier cost (${watchedCurrency}, finance-only)`}
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormTextField
                  control={createForm.control}
                  name="currency"
                  maxLength={3}
                  minLength={3}
                  label="Currency (ISO 3-letter)"
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface uppercase"
                />
                <FormTextField
                  control={createForm.control}
                  name="notes"
                  label="Notes (optional)"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
              </div>
              <div>
                <Button
                  type="submit"
                  variant="navy"
                  disabled={createForm.formState.isSubmitting}
                  className="h-11 px-5 text-sm font-semibold"
                >
                  {createForm.formState.isSubmitting ? "Creating draft..." : "Create draft invoice"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {invoices.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="p-8 text-center">
            <FileSpreadsheet className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No invoices found</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Issued invoices, payment settlements, and receipts appear here as shipments move
              through billing.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y divide-border">
            {invoices.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-navy">
                      {inv.invoiceNumber}
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-xs font-semibold capitalize ${invoiceBadgeClass(inv.status)}`}
                    >
                      {inv.status.replace(/_/g, " ")}
                    </Badge>
                    {inv.customerApprovalRequired ? (
                      <Badge
                        variant="outline"
                        className="border-amber-200 bg-amber-50 text-xs font-semibold text-amber-900"
                      >
                        Adjustment pending customer approval
                      </Badge>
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
          {nextCursor ? (
            <div className="border-t border-border p-4">
              <Button
                type="button"
                variant="outline"
                disabled={loadingMore}
                onClick={handleLoadMore}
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

const settlementFormSchema = z.object({
  amountMajor: z.string().min(1, "Enter a settlement amount."),
  method: z.enum(MANUAL_SETTLEMENT_METHODS),
  externalReference: z.string().trim().min(2, "Enter external transfer reference.").max(120),
  settledAt: z.string().trim().min(8, "Select a settlement date."),
  evidenceNotes: z.string().trim().min(2, "Enter settlement verification notes.").max(1000),
})

const carrierCostFormSchema = z.object({
  description: z.string().trim().min(2, "Enter a carrier bill description.").max(200),
  amountMajor: z.string().min(1, "Enter carrier cost."),
})

const adjustmentFormSchema = z.object({
  kind: z.enum(
    INVOICE_LINE_KINDS.filter((k) => k === "surcharge" || k === "credit") as [
      "surcharge",
      "credit",
    ],
  ),
  description: z.string().trim().min(2, "Enter adjustment description.").max(200),
  amountMajor: z.string().min(1, "Enter adjustment amount."),
})

const draftEditFormSchema = z.object({
  dueDate: z.string().trim().min(8, "Select a due date."),
  notes: z.string().trim().max(1000),
})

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
  const settlementKeyRef = useRef<{ fingerprint: string; key: string } | null>(null)
  const [invoice, setInvoice] = useState(initialInvoice)
  const [actionBusy, setActionBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const settlementForm = useForm<
    z.input<typeof settlementFormSchema>,
    unknown,
    z.output<typeof settlementFormSchema>
  >({
    resolver: zodResolver(settlementFormSchema),
    defaultValues: {
      amountMajor: minorToMajorInput(initialInvoice.currency, initialInvoice.remainingBalanceMinor),
      method: "bank_transfer",
      externalReference: "",
      settledAt: defaultSettlementDate,
      evidenceNotes: "",
    },
  })

  const carrierCostForm = useForm<
    z.input<typeof carrierCostFormSchema>,
    unknown,
    z.output<typeof carrierCostFormSchema>
  >({
    resolver: zodResolver(carrierCostFormSchema),
    defaultValues: {
      description: "",
      amountMajor: "",
    },
  })

  const adjustmentForm = useForm<
    z.input<typeof adjustmentFormSchema>,
    unknown,
    z.output<typeof adjustmentFormSchema>
  >({
    resolver: zodResolver(adjustmentFormSchema),
    defaultValues: {
      kind: "surcharge",
      description: "",
      amountMajor: "",
    },
  })

  const draftEditForm = useForm<
    z.input<typeof draftEditFormSchema>,
    unknown,
    z.output<typeof draftEditFormSchema>
  >({
    resolver: zodResolver(draftEditFormSchema),
    defaultValues: {
      dueDate: initialInvoice.dueDate.toISOString().slice(0, 10),
      notes: initialInvoice.notes ?? "",
    },
  })

  const hasUnapprovedLines = invoice.lines.some((line) => !line.isApproved)
  const busy =
    actionBusy ||
    settlementForm.formState.isSubmitting ||
    carrierCostForm.formState.isSubmitting ||
    adjustmentForm.formState.isSubmitting ||
    draftEditForm.formState.isSubmitting

  async function handleIssueInvoice() {
    setError(null)
    setMessage(null)
    setActionBusy(true)
    try {
      const issued = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}/issue`, {
        method: "POST",
      })
      setInvoice(issued)
      settlementForm.setValue(
        "amountMajor",
        minorToMajorInput(issued.currency, issued.remainingBalanceMinor),
      )
      setMessage(`Issued invoice ${issued.invoiceNumber} with BillingProfile snapshot.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to issue invoice.")
    } finally {
      setActionBusy(false)
    }
  }

  async function handleUpdateDraft(values: z.output<typeof draftEditFormSchema>) {
    setError(null)
    setMessage(null)
    try {
      const updated = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          dueDate: values.dueDate,
          notes: values.notes.trim() || null,
        }),
      })
      setInvoice(updated)
      setMessage("Updated draft invoice details.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to update draft invoice.")
    }
  }

  async function handleRecordSettlement(values: z.output<typeof settlementFormSchema>) {
    setError(null)
    setMessage(null)
    const amountMinor = parseMajorToMinor(values.amountMajor, invoice.currency)
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      setError("Enter a positive settlement amount.")
      return
    }
    const payload = {
      amountMinor,
      method: values.method,
      externalReference: values.externalReference.trim(),
      settledAt: values.settledAt,
      evidenceNotes: values.evidenceNotes.trim() || null,
    }
    const fingerprint = JSON.stringify(payload)
    if (!settlementKeyRef.current || settlementKeyRef.current.fingerprint !== fingerprint) {
      settlementKeyRef.current = { fingerprint, key: generateIdempotencyKey("settle") }
    }
    try {
      const res = await webApiFetch<{
        readonly invoice: InvoiceView
        readonly receipt: ReceiptView
      }>(`/invoices/${invoice.id}/settlements`, {
        method: "POST",
        headers: { "Idempotency-Key": settlementKeyRef.current.key },
        body: fingerprint,
      })
      settlementKeyRef.current = null
      setInvoice(res.invoice)
      settlementForm.reset({
        amountMajor: minorToMajorInput(res.invoice.currency, res.invoice.remainingBalanceMinor),
        method: values.method,
        externalReference: "",
        settledAt: values.settledAt,
        evidenceNotes: "",
      })
      setMessage(`Recorded settlement and issued receipt ${res.receipt.reference}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to record settlement.")
    }
  }

  async function handleAddCarrierCost(values: z.output<typeof carrierCostFormSchema>) {
    setError(null)
    setMessage(null)
    const minor = parseMajorToMinor(values.amountMajor, invoice.currency)
    if (!Number.isInteger(minor) || minor < 0) {
      setError("Enter a valid non-negative carrier cost.")
      return
    }
    try {
      const updated = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          addCarrierCostLines: [
            {
              kind: "carrier_cost",
              description: values.description.trim(),
              quantity: 1,
              unitAmountMinor: minor,
            },
          ],
        }),
      })
      setInvoice(updated)
      carrierCostForm.reset({ description: "", amountMajor: "" })
      setMessage("Recorded internal carrier cost line for margin reconciliation.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to record carrier cost.")
    }
  }

  async function handleProposeAdjustment(values: z.output<typeof adjustmentFormSchema>) {
    setError(null)
    setMessage(null)
    const minor = parseMajorToMinor(values.amountMajor, invoice.currency)
    if (!Number.isInteger(minor) || minor <= 0) {
      setError("Enter a positive adjustment amount.")
      return
    }
    try {
      const updated = await webApiFetch<InvoiceView>(`/invoices/${invoice.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          proposeAdjustmentLine: {
            kind: values.kind,
            description: values.description.trim(),
            quantity: 1,
            unitAmountMinor: minor,
          },
        }),
      })
      setInvoice(updated)
      adjustmentForm.reset({ kind: values.kind, description: "", amountMajor: "" })
      setMessage("Prepared separate post-issue adjustment line for approval.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Failed to propose adjustment.")
    }
  }

  async function handleApproveAdjustmentLine(lineId: string) {
    setError(null)
    setMessage(null)
    setActionBusy(true)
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
      setActionBusy(false)
    }
  }

  async function handleCustomerApproveAdjustment() {
    setError(null)
    setMessage(null)
    setActionBusy(true)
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
      setActionBusy(false)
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
                    <Button
                      type="button"
                      variant="navy"
                      disabled={busy}
                      onClick={() => handleApproveAdjustmentLine(line.id)}
                      className="h-9 px-3 text-xs font-semibold"
                    >
                      Approve adjustment
                    </Button>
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

      <aside aria-label="Invoice actions" className="flex flex-col gap-6">
        {canApproveCustomerAdjustment &&
        invoice.customerApprovalRequired &&
        invoice.lines.some(
          (l) => l.kind === "surcharge" && l.isApproved && l.isCustomerApproved === false,
        ) ? (
          <Card className="border-amber-200 bg-amber-50">
            <CardContent className="flex flex-col gap-3 p-5">
              <h3 className="text-sm font-bold text-amber-950">Adjustment awaiting approval</h3>
              <p className="text-xs text-amber-900">
                Approve this post-issue surcharge on behalf of your company to add it to your
                payable invoice total.
              </p>
              <Button
                type="button"
                variant="navy"
                disabled={busy}
                onClick={handleCustomerApproveAdjustment}
                className="h-11 w-full text-sm font-semibold"
              >
                Approve billing adjustment
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {canManageFinance && invoice.status === "draft" ? (
          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              <h3 className="text-base font-bold text-navy">Issue invoice</h3>
              <p className="text-xs text-muted-foreground">
                Snapshots the company BillingProfile and locks customer-facing draft lines.
              </p>
              {hasUnapprovedLines ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                  Approve pending credit lines before issuing.
                </p>
              ) : null}
              <Button
                type="button"
                disabled={busy || hasUnapprovedLines}
                onClick={handleIssueInvoice}
                className="h-11 w-full text-sm font-semibold text-navy-deep"
              >
                Issue invoice now
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {canManageFinance && invoice.status === "draft" ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={draftEditForm.handleSubmit(handleUpdateDraft)}
                className="flex flex-col gap-3"
              >
                <h3 className="text-sm font-bold text-navy">Edit draft details</h3>
                <FormTextField
                  control={draftEditForm.control}
                  name="dueDate"
                  type="date"
                  label="Due date"
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <FormTextareaField
                  control={draftEditForm.control}
                  name="notes"
                  rows={2}
                  label="Invoice notes"
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="bg-surface p-2"
                />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={busy}
                  className="h-10 w-full bg-surface text-xs font-semibold text-navy hover:bg-white"
                >
                  Save draft changes
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        {canManageFinance &&
        (invoice.status === "issued" || invoice.status === "partially_paid") ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={(event) =>
                  void settlementForm.handleSubmit(handleRecordSettlement)(event)
                }
                className="flex flex-col gap-4"
              >
                <h3 className="text-base font-bold text-navy">Record verified settlement</h3>
                <FormTextField
                  control={settlementForm.control}
                  name="amountMajor"
                  type="number"
                  step={getCurrencyMajorStep(invoice.currency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Amount (${invoice.currency})`}
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
                <FormSelectField
                  control={settlementForm.control}
                  name="method"
                  label="Method"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                  options={MANUAL_SETTLEMENT_METHODS.map((m) => ({
                    value: m,
                    label: m.replace(/_/g, " "),
                  }))}
                />
                <FormTextField
                  control={settlementForm.control}
                  name="externalReference"
                  label="External transfer reference"
                  required
                  placeholder="WIRE-2026-8841"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
                <FormTextField
                  control={settlementForm.control}
                  name="settledAt"
                  type="date"
                  label="Settlement date"
                  required
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
                <FormTextField
                  control={settlementForm.control}
                  name="evidenceNotes"
                  label="Verification notes"
                  required
                  placeholder="Bank receipt or wire advice verified"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                />
                <Button
                  type="submit"
                  disabled={busy || invoice.remainingBalanceMinor <= 0}
                  className="h-11 w-full text-sm font-semibold text-navy-deep"
                >
                  Record settlement & receipt
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        {canManageFinance ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={carrierCostForm.handleSubmit(handleAddCarrierCost)}
                className="flex flex-col gap-3"
              >
                <h3 className="text-sm font-bold text-navy">Add carrier cost bill line</h3>
                <FormTextField
                  control={carrierCostForm.control}
                  name="description"
                  label="Carrier bill description"
                  required
                  placeholder="Port detention bill"
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <FormTextField
                  control={carrierCostForm.control}
                  name="amountMajor"
                  type="number"
                  step={getCurrencyMajorStep(invoice.currency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Cost (${invoice.currency})`}
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={busy}
                  className="h-11 w-full bg-surface text-sm font-semibold text-navy hover:bg-white"
                >
                  Record carrier cost
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        {canManageFinance && invoice.status !== "draft" && invoice.status !== "void" ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={adjustmentForm.handleSubmit(handleProposeAdjustment)}
                className="flex flex-col gap-3"
              >
                <h3 className="text-sm font-bold text-navy">Prepare post-issue adjustment</h3>
                <FormSelectField
                  control={adjustmentForm.control}
                  name="kind"
                  label="Adjustment kind"
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                  options={INVOICE_LINE_KINDS.filter(
                    (k) => k === "surcharge" || k === "credit",
                  ).map((k) => ({ value: k, label: k }))}
                />
                <FormTextField
                  control={adjustmentForm.control}
                  name="description"
                  label="Reason / description"
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <FormTextField
                  control={adjustmentForm.control}
                  name="amountMajor"
                  type="number"
                  step={getCurrencyMajorStep(invoice.currency)}
                  min="0"
                  valueAsNumber={false}
                  label={`Amount (${invoice.currency})`}
                  required
                  labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  className="h-11 bg-surface"
                />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={busy}
                  className="h-11 w-full bg-surface text-sm font-semibold text-navy hover:bg-white"
                >
                  Submit adjustment for approval
                </Button>
              </form>
            </CardContent>
          </Card>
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
