"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { webApiFetch, webApiFetchPaged } from "@/lib/client-api"

function formatMinor(minor: number, currency: string): string {
  return `${currency} ${(minor / 100).toFixed(2)}`
}

export interface OperationsReportProp {
  readonly generatedAt: string
  readonly summary: {
    readonly quoteRequestsTotal: number
    readonly quotesIssuedCount: number
    readonly medianRequestToOfferHours: number | null
    readonly openBookings: readonly { reference: string; ageHours: number }[]
    readonly outstandingQuotes: readonly { reference: string; ageHours: number }[]
    readonly rejectedBookingsCount: number
    readonly manualCorrectionRatio: number | null
    readonly shipmentCount: number
    readonly avgRequestToOfferHours: number | null
    readonly bookingsConfirmedCount: number
    readonly avgAcceptanceToConfirmationHours: number | null
    readonly activeShipmentsCount: number
    readonly deliveredShipmentsCount: number
    readonly shipmentsRequiringManualCorrection: number
    readonly openExceptionsCount: number
    readonly overdueConfirmationExceptionsCount: number
  }
  readonly byService: readonly {
    readonly service: string
    readonly quoteRequests: number
    readonly bookings: number
    readonly shipments: number
    readonly delivered: number
    readonly manualCorrections: number
  }[]
  readonly shipmentRows: readonly {
    readonly shipmentReference: string
    readonly companyName: string
    readonly service: string
    readonly origin: string
    readonly destination: string
    readonly status: string
    readonly carrierName: string | null
    readonly correctionReasons: readonly string[]
    readonly manualCorrectionRequired: boolean
    readonly openExceptionCount: number
    readonly createdAt: string
  }[]
}

export interface FinanceReportProp {
  readonly generatedAt: string
  readonly summary: {
    readonly totalInvoices: number
    readonly openDisputesCount: number
    readonly resolvedAdjustedDisputesCount: number
    readonly claimsCount: number
    readonly refundsSucceededCount: number
    readonly currenciesCount: number
  }
  readonly byCurrency: readonly {
    readonly currency: string
    readonly provisionalCount: number
    readonly invoiceCount: number
    readonly totalInvoicedMinor: number
    readonly totalCreditedMinor: number
    readonly netInvoicedMinor: number
    readonly totalSettledMinor: number
    readonly totalRefundedMinor: number
    readonly outstandingMinor: number
    readonly estimatedMarginMinor: number
    readonly actualMarginMinor: number
  }[]
  readonly shipmentMarginRows: readonly {
    readonly bookingReference: string
    readonly shipmentReference: string | null
    readonly companyName: string
    readonly service: string
    readonly currency: string
    readonly agreedSellingMinor: number
    readonly estimatedCostMinor: number
    readonly estimatedMarginMinor: number
    readonly actualInvoicedMinor: number
    readonly actualCarrierCostMinor: number
    readonly provisionalReason: string | null
    readonly actualMarginMinor: number | null
    readonly varianceMinor: number | null
  }[]
}

export interface ReportExportProp {
  readonly id: string
  readonly reference: string
  readonly reportType: "operations" | "finance"
  readonly format: string
  readonly status: "pending" | "processing" | "completed" | "failed" | "expired"
  readonly fileName: string | null
  readonly byteSize: number | null
  readonly rowCount: number | null
  readonly errorMessage: string | null
  readonly expiresAt: string
  readonly completedAt: string | null
  readonly createdAt: string
  readonly downloadPath: string | null
}

export function AdminReportsView({
  staffRole,
  operationsReport,
  financeReport,
  initialExports,
  initialNextCursor = null,
}: {
  readonly staffRole: "operations" | "finance"
  readonly operationsReport: OperationsReportProp | null
  readonly financeReport: FinanceReportProp | null
  readonly initialExports: readonly ReportExportProp[]
  readonly initialNextCursor?: string | null
}) {
  const router = useRouter()
  const [prevInitialExports, setPrevInitialExports] = useState(initialExports)
  const [exportsList, setExportsList] = useState(initialExports)
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (prevInitialExports !== initialExports) {
    setPrevInitialExports(initialExports)
    setExportsList(initialExports)
    setNextCursor(initialNextCursor)
  }

  const reportType = staffRole === "operations" ? "operations" : "finance"

  async function handleLoadMoreExports() {
    if (!nextCursor) return
    setLoadingMore(true)
    setError(null)
    try {
      const page = await webApiFetchPaged<readonly ReportExportProp[]>(
        `/reports/exports?reportType=${reportType}&cursor=${encodeURIComponent(nextCursor)}&limit=25`,
      )
      setExportsList((prev) => [...prev, ...page.data])
      setNextCursor(page.page.nextCursor)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load more exports.")
    } finally {
      setLoadingMore(false)
    }
  }

  async function handleGenerateExport() {
    setBusy(true)
    setFeedback(null)
    setError(null)
    try {
      const created = await webApiFetch<ReportExportProp>("/reports/exports", {
        method: "POST",
        body: JSON.stringify({
          reportType,
          format: "csv",
        }),
      })
      setExportsList((prev) => [created, ...prev])
      setFeedback(
        `Queued private CSV export ${created.reference}. Background worker will generate the expiring download link.`,
      )
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not request CSV export.")
    } finally {
      setBusy(false)
    }
  }

  async function handleRefreshExport(exportId: string) {
    setBusy(true)
    setError(null)
    try {
      const updated = await webApiFetch<ReportExportProp>(`/reports/exports/${exportId}`)
      setExportsList((prev) => prev.map((item) => (item.id === exportId ? updated : item)))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not refresh export status.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      {feedback ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
        >
          {feedback}
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-900"
        >
          {error}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-white px-6 py-4">
        <div>
          <h2 className="font-heading text-lg font-bold text-navy">
            {staffRole === "operations"
              ? "Operations SLA & exception metrics"
              : "Finance reconciliation & margin report"}
          </h2>
          <p className="text-xs text-muted-foreground">
            Scoped strictly to your assigned customer companies. Exports expire automatically after
            24 hours.
          </p>
        </div>
        <Button
          type="button"
          variant="navy"
          disabled={busy}
          onClick={handleGenerateExport}
          className="min-h-11 px-4 font-semibold"
        >
          Export {reportType} CSV
        </Button>
      </div>

      {operationsReport ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-white p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase">
                Quote requests
              </div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {operationsReport.summary.quoteRequestsTotal}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Issued: {operationsReport.summary.quotesIssuedCount} (median{" "}
                {operationsReport.summary.medianRequestToOfferHours ?? "—"}h)
              </div>
            </div>
            <div className="rounded-xl border border-border bg-white p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase">
                Confirmed bookings
              </div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {operationsReport.summary.bookingsConfirmedCount}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Rejected {operationsReport.summary.rejectedBookingsCount} - Average time{" "}
                {operationsReport.summary.avgAcceptanceToConfirmationHours ?? "—"}h
              </div>
            </div>
            <div className="rounded-xl border border-border bg-white p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase">
                Manual corrections
              </div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {operationsReport.summary.shipmentsRequiringManualCorrection}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                of {operationsReport.summary.shipmentCount} shipments{" "}
                {operationsReport.summary.manualCorrectionRatio === null
                  ? ""
                  : "(" + (operationsReport.summary.manualCorrectionRatio * 100).toFixed(1) + "%)"}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-white p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase">
                Open exceptions
              </div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {operationsReport.summary.openExceptionsCount}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Overdue confirmations {operationsReport.summary.overdueConfirmationExceptionsCount}{" "}
                - Delivered {operationsReport.summary.deliveredShipmentsCount}
              </div>
            </div>
          </div>

          <section className="grid gap-4 md:grid-cols-2">
            {[
              { title: "Awaiting first offer", items: operationsReport.summary.outstandingQuotes },
              {
                title: "Awaiting carrier confirmation",
                items: operationsReport.summary.openBookings,
              },
            ].map((group) => (
              <details
                key={group.title}
                className="rounded-xl border border-border bg-white p-5 text-sm text-navy"
              >
                <summary className="cursor-pointer font-semibold">
                  {group.title} ({group.items.length})
                </summary>
                {group.items.map((item) => (
                  <p key={item.reference} className="mt-2">
                    {item.reference} - {item.ageHours} hours
                  </p>
                ))}
              </details>
            ))}
          </section>
          <details className="rounded-xl border border-border bg-white p-5 text-sm text-navy">
            <summary className="cursor-pointer font-semibold">
              Correction reasons by shipment
            </summary>
            {operationsReport.shipmentRows
              .filter((row) => row.manualCorrectionRequired)
              .map((row) => (
                <p key={row.shipmentReference} className="mt-2">
                  {row.shipmentReference} - {row.correctionReasons.join(", ")}
                </p>
              ))}
            {operationsReport.summary.shipmentsRequiringManualCorrection === 0 && (
              <p>No corrections recorded.</p>
            )}
          </details>
          <section className="rounded-xl border border-border bg-white">
            <div className="border-b border-border px-6 py-4">
              <h3 className="font-heading text-base font-bold text-navy">Volume by service mode</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface text-xs text-muted-foreground uppercase">
                  <tr>
                    <th className="px-6 py-3">Service</th>
                    <th className="px-6 py-3">Quotes</th>
                    <th className="px-6 py-3">Bookings</th>
                    <th className="px-6 py-3">Shipments</th>
                    <th className="px-6 py-3">Delivered</th>
                    <th className="px-6 py-3">Manual corrections</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {operationsReport.byService.map((row) => (
                    <tr key={row.service}>
                      <td className="px-6 py-3 font-semibold text-navy">{row.service}</td>
                      <td className="px-6 py-3 text-navy">{row.quoteRequests}</td>
                      <td className="px-6 py-3 text-navy">{row.bookings}</td>
                      <td className="px-6 py-3 text-navy">{row.shipments}</td>
                      <td className="px-6 py-3 text-navy">{row.delivered}</td>
                      <td className="px-6 py-3 text-navy">{row.manualCorrections}</td>
                    </tr>
                  ))}
                  {operationsReport.byService.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-6 text-center text-muted-foreground">
                        No scoped operational records yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}

      {financeReport ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-white p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase">
                Active invoices
              </div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {financeReport.summary.totalInvoices}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Currencies: {financeReport.summary.currenciesCount}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-white p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase">Disputes</div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {financeReport.summary.openDisputesCount} open
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Adjusted: {financeReport.summary.resolvedAdjustedDisputesCount}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-white p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase">Claims</div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {financeReport.summary.claimsCount}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-white p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase">
                Completed refunds
              </div>
              <div className="mt-1 text-2xl font-bold text-navy">
                {financeReport.summary.refundsSucceededCount}
              </div>
            </div>
          </div>

          <section className="rounded-xl border border-border bg-white">
            <div className="border-b border-border px-6 py-4">
              <h3 className="font-heading text-base font-bold text-navy">
                Reconciliation by currency
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface text-xs text-muted-foreground uppercase">
                  <tr>
                    <th className="px-6 py-3">Currency</th>
                    <th className="px-6 py-3">Net invoiced</th>
                    <th className="px-6 py-3">Settled</th>
                    <th className="px-6 py-3">Refunded</th>
                    <th className="px-6 py-3">Outstanding</th>
                    <th className="px-6 py-3">Est. margin</th>
                    <th className="px-6 py-3">Actual margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {financeReport.byCurrency.map((row) => (
                    <tr key={row.currency}>
                      <td className="px-6 py-3 font-semibold text-navy">{row.currency}</td>
                      <td className="px-6 py-3 text-navy">
                        {formatMinor(row.netInvoicedMinor, row.currency)}
                      </td>
                      <td className="px-6 py-3 text-navy">
                        {formatMinor(row.totalSettledMinor, row.currency)}
                      </td>
                      <td className="px-6 py-3 text-navy">
                        {formatMinor(row.totalRefundedMinor, row.currency)}
                      </td>
                      <td className="px-6 py-3 font-semibold text-navy">
                        {formatMinor(row.outstandingMinor, row.currency)}
                      </td>
                      <td className="px-6 py-3 text-navy">
                        {formatMinor(row.estimatedMarginMinor, row.currency)}
                      </td>
                      <td className="px-6 py-3 font-semibold text-navy">
                        {formatMinor(row.actualMarginMinor, row.currency)}
                        {row.provisionalCount > 0 && (
                          <div className="text-xs text-muted-foreground">
                            {row.provisionalCount} provisional excluded
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {financeReport.byCurrency.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-6 text-center text-muted-foreground">
                        No financial transactions in assigned companies yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
          <details className="rounded-xl border border-border bg-white p-5 text-sm text-navy">
            <summary className="cursor-pointer font-semibold">
              Margin variance by booking ({financeReport.shipmentMarginRows.length})
            </summary>
            {financeReport.shipmentMarginRows.map((row) => (
              <p className="mt-2" key={row.bookingReference}>
                {row.bookingReference} -{" "}
                {row.varianceMinor === null
                  ? "Provisional - " + row.provisionalReason
                  : "Actual less estimated margin " + formatMinor(row.varianceMinor, row.currency)}
              </p>
            ))}
          </details>
        </>
      ) : null}

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle as="h2" className="text-base font-bold text-navy">
            Private CSV exports
          </CardTitle>
          <CardDescription className="text-xs">
            Authenticated staff downloads expire automatically after 24 hours.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-border">
            {exportsList.map((exp) => (
              <div
                key={exp.id}
                className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 text-sm"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-navy">{exp.reference}</span>
                    <Badge variant="outline" className="text-navy">
                      {exp.status}
                    </Badge>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {exp.fileName ?? `${exp.reportType}.csv`} · Rows: {exp.rowCount ?? "—"} ·
                    Expires {new Date(exp.expiresAt).toLocaleString()}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {exp.downloadPath ? (
                    <a
                      href={exp.downloadPath}
                      className="rounded-lg bg-navy px-4 py-2 text-xs font-semibold text-white hover:bg-navy/90"
                    >
                      Download CSV
                    </a>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleRefreshExport(exp.id)}
                      className="font-semibold text-navy"
                    >
                      Refresh status
                    </Button>
                  )}
                </div>
              </div>
            ))}
            {exportsList.length === 0 ? (
              <div className="px-6 py-6 text-center text-sm text-muted-foreground">
                No exports requested yet.
              </div>
            ) : null}
          </div>
          {nextCursor ? (
            <div className="border-t border-border px-6 py-4">
              <Button
                type="button"
                variant="outline"
                disabled={loadingMore}
                onClick={handleLoadMoreExports}
                className="h-10 px-4 text-xs font-semibold text-navy"
              >
                {loadingMore ? "Loading..." : "Load more"}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
