"use client"

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  Package,
  Plus,
  Route,
  Search,
  Trash2,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react"

import { SERVICE_MODES } from "@/contracts/common"
import { QUOTE_CHARGE_CATEGORIES } from "@/contracts/quotes"
import { WebApiError, webApiFetch, webApiFetchPaged } from "@/lib/client-api"
import type {
  QuoteChargeCategory,
  QuoteRequestStatus,
  QuoteRequestView,
  QuoteVersionPublic,
} from "@/server/modules/quotes/domain/quote"

import { GUEST_QUOTE_CLAIM_STORAGE_KEY } from "./public-quote-wizard"

type ServiceMode = (typeof SERVICE_MODES)[number]

function generateIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `${prefix}-${Date.now()}`
}

function formatMoney(currency: string, minor: number): string {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`
}

function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "Not set"
  const parsed = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(parsed.getTime())) return "Invalid date"
  return parsed.toISOString().slice(0, 10)
}

function isVersionExpired(version: QuoteVersionPublic): boolean {
  if (version.status === "expired") return true
  return new Date(version.validUntil).getTime() <= Date.now()
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "accepted":
    case "confirmed":
      return "bg-emerald-50 text-emerald-900 border-emerald-200"
    case "quoted":
    case "issued":
      return "bg-sky-50 text-sky-900 border-sky-200"
    case "awaiting_carrier_confirmation":
      return "bg-amber-50 text-amber-900 border-amber-200"
    case "expired":
    case "cancelled":
    case "superseded":
      return "bg-red-50 text-red-900 border-red-200"
    default:
      return "bg-slate-100 text-navy border-border"
  }
}

function formatBookingStatusLabel(status: string): string {
  switch (status) {
    case "awaiting_carrier_confirmation":
      return "Awaiting carrier confirmation"
    case "confirmed":
      return "Carrier confirmed"
    case "rejected":
      return "Booking rejected"
    case "cancelled":
      return "Booking cancelled"
    default:
      return status.replaceAll("_", " ")
  }
}

function parseMajorToMinor(raw: string): number {
  const num = Number(raw)
  if (!Number.isFinite(num) || num < 0) {
    return 0
  }
  return Math.round(num * 100)
}

export function QuotesDirectoryView({
  portal,
  initialQuotes,
  initialNextCursor,
  claimTokenFromUrl,
  canCreateRequest,
}: {
  readonly portal: "client" | "admin"
  readonly initialQuotes: readonly QuoteRequestView[]
  readonly initialNextCursor: string | null
  readonly claimTokenFromUrl?: string | null
  readonly canCreateRequest: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [prevInitialQuotes, setPrevInitialQuotes] = useState(initialQuotes)
  const [addedQuotes, setAddedQuotes] = useState<readonly QuoteRequestView[]>([])
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | QuoteRequestStatus>("all")
  const [remotePage, setRemotePage] = useState<{
    readonly items: readonly QuoteRequestView[]
    readonly nextCursor: string | null
  } | null>(null)

  if (prevInitialQuotes !== initialQuotes) {
    setPrevInitialQuotes(initialQuotes)
    setAddedQuotes([])
    setRemotePage(null)
  }
  const [loadingDirectory, setLoadingDirectory] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const searchTimerRef = useRef<number | null>(null)
  const searchSeqRef = useRef(0)
  const loadMoreSeqRef = useRef(0)

  const [storedClaimToken, setStoredClaimToken] = useState<string | null>(null)
  const [claimDismissed, setClaimDismissed] = useState(false)
  const [claiming, setClaiming] = useState(false)
  const [claimMessage, setClaimMessage] = useState<string | null>(null)
  const [claimError, setClaimError] = useState<string | null>(null)

  const pendingClaimToken = claimDismissed ? null : (claimTokenFromUrl ?? storedClaimToken)

  const quotes = useMemo(() => {
    const baseItems = remotePage ? remotePage.items : initialQuotes
    if (addedQuotes.length === 0) return baseItems
    const addedIds = new Set(addedQuotes.map((q) => q.id))
    return [...addedQuotes, ...baseItems.filter((q) => !addedIds.has(q.id))]
  }, [addedQuotes, initialQuotes, remotePage])

  const activeNextCursor = remotePage ? remotePage.nextCursor : initialNextCursor

  useEffect(() => {
    if (claimTokenFromUrl || portal !== "client" || typeof window === "undefined") {
      return
    }
    const timer = window.setTimeout(() => {
      const saved = window.sessionStorage.getItem(GUEST_QUOTE_CLAIM_STORAGE_KEY)
      if (!saved) return
      try {
        const parsed = JSON.parse(saved) as { claimToken?: string }
        if (parsed.claimToken) {
          setStoredClaimToken(parsed.claimToken)
        }
      } catch {
        // Ignore malformed storage entries.
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [claimTokenFromUrl, portal])

  useEffect(() => {
    return () => {
      if (searchTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(searchTimerRef.current)
      }
    }
  }, [])

  function buildQuotesQuery(params: {
    readonly q: string
    readonly status: "all" | QuoteRequestStatus
    readonly cursor?: string | null
  }): string {
    const query = new URLSearchParams({ limit: "50" })
    if (params.q.trim()) query.set("q", params.q.trim())
    if (params.status !== "all") query.set("status", params.status)
    if (params.cursor) query.set("cursor", params.cursor)
    return `/quotes?${query.toString()}`
  }

  async function fetchFilteredDirectory(
    nextSearch: string,
    nextStatus: "all" | QuoteRequestStatus,
  ) {
    const seq = ++searchSeqRef.current
    loadMoreSeqRef.current += 1
    setLoadingMore(false)
    if (!nextSearch.trim() && nextStatus === "all") {
      setRemotePage(null)
      setListError(null)
      setLoadingDirectory(false)
      return
    }
    setLoadingDirectory(true)
    setListError(null)
    try {
      const result = await webApiFetchPaged<QuoteRequestView[]>(
        buildQuotesQuery({ q: nextSearch, status: nextStatus }),
      )
      if (seq !== searchSeqRef.current) return
      setRemotePage({ items: result.data, nextCursor: result.page.nextCursor })
    } catch (caught) {
      if (seq !== searchSeqRef.current) return
      setListError(caught instanceof WebApiError ? caught.message : "Unable to load quotes.")
    } finally {
      if (seq === searchSeqRef.current) {
        setLoadingDirectory(false)
      }
    }
  }

  function handleSearchChange(value: string) {
    searchSeqRef.current += 1
    loadMoreSeqRef.current += 1
    setLoadingMore(false)
    setSearch(value)
    if (searchTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(searchTimerRef.current)
    }
    if (typeof window === "undefined") return
    searchTimerRef.current = window.setTimeout(() => {
      void fetchFilteredDirectory(value, statusFilter)
    }, 200)
  }

  function handleStatusChange(value: "all" | QuoteRequestStatus) {
    searchSeqRef.current += 1
    loadMoreSeqRef.current += 1
    setLoadingMore(false)
    setStatusFilter(value)
    if (searchTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(searchTimerRef.current)
    }
    void fetchFilteredDirectory(search, value)
  }

  async function handleLoadMore() {
    if (!activeNextCursor || loadingMore || loadingDirectory) return
    const filterSeq = searchSeqRef.current
    const loadSeq = ++loadMoreSeqRef.current
    const existing = remotePage ? remotePage.items : initialQuotes
    setLoadingMore(true)
    setListError(null)
    try {
      const result = await webApiFetchPaged<QuoteRequestView[]>(
        buildQuotesQuery({ q: search, status: statusFilter, cursor: activeNextCursor }),
      )
      if (filterSeq !== searchSeqRef.current || loadSeq !== loadMoreSeqRef.current) return
      const seenIds = new Set(existing.map((item) => item.id))
      const appended = result.data.filter((item) => !seenIds.has(item.id))
      setRemotePage({
        items: [...existing, ...appended],
        nextCursor: result.page.nextCursor,
      })
    } catch (caught) {
      if (filterSeq !== searchSeqRef.current || loadSeq !== loadMoreSeqRef.current) return
      setListError(caught instanceof WebApiError ? caught.message : "Unable to load more quotes.")
    } finally {
      if (loadSeq === loadMoreSeqRef.current) {
        setLoadingMore(false)
      }
    }
  }

  const filteredQuotes = useMemo(() => {
    const query = search.trim().toLowerCase()
    return quotes.filter((quote) => {
      if (statusFilter !== "all" && quote.status !== statusFilter) return false
      if (!query) return true
      const haystack = [
        quote.reference,
        quote.origin,
        quote.destination,
        quote.service,
        quote.companyName ?? "",
        quote.cargoItems[0]?.goodsDescription ?? "",
      ]
        .join(" ")
        .toLowerCase()
      return haystack.includes(query)
    })
  }, [quotes, search, statusFilter])

  async function handleClaimQuote() {
    if (!pendingClaimToken) return
    setClaiming(true)
    setClaimError(null)
    setClaimMessage(null)

    try {
      const claimed = await webApiFetch<QuoteRequestView>("/public/quote-requests/claim", {
        method: "POST",
        body: JSON.stringify({ claimToken: pendingClaimToken }),
      })

      if (typeof window !== "undefined") {
        window.sessionStorage.removeItem(GUEST_QUOTE_CLAIM_STORAGE_KEY)
      }
      setClaimDismissed(true)
      setStoredClaimToken(null)
      setClaimMessage(`Quote ${claimed.reference} claimed into your workspace.`)
      setAddedQuotes((prev) => [claimed, ...prev.filter((q) => q.id !== claimed.id)])
      router.replace(`${base}/quotes`)
      router.refresh()
    } catch (caught) {
      setClaimError(
        caught instanceof WebApiError
          ? caught.message
          : "Unable to claim guest quote into this workspace.",
      )
    } finally {
      setClaiming(false)
    }
  }

  return (
    <div className="space-y-6">
      {portal === "client" && pendingClaimToken ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-navy">Guest quote ready to claim</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Attach your saved guest quote request to your verified active company workspace.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={claiming}
                onClick={handleClaimQuote}
                className="inline-flex min-h-10 items-center gap-2 rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
              >
                <span>{claiming ? "Claiming quote..." : "Claim guest quote"}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setClaimDismissed(true)
                  setStoredClaimToken(null)
                  if (typeof window !== "undefined") {
                    window.sessionStorage.removeItem(GUEST_QUOTE_CLAIM_STORAGE_KEY)
                  }
                }}
                className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-3 py-2 text-xs font-semibold text-navy"
              >
                Dismiss
              </button>
            </div>
          </div>
          {claimError ? (
            <p role="alert" className="mt-3 text-xs font-semibold text-red-700">
              {claimError}
            </p>
          ) : null}
        </div>
      ) : null}

      {claimMessage ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
          <span>{claimMessage}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-white p-5">
        <div className="relative min-w-[240px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search quotes"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search by reference, port, company, or cargo..."
            className="min-h-11 w-full rounded-md border border-border pr-3 pl-9 text-sm focus:border-navy focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="quote-status-filter" className="sr-only">
            Filter by quote status
          </label>
          <select
            id="quote-status-filter"
            value={statusFilter}
            onChange={(e) => handleStatusChange(e.target.value as "all" | QuoteRequestStatus)}
            className="min-h-11 rounded-md border border-border bg-white px-3 py-2 text-xs font-semibold text-navy"
          >
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
            <option value="in_review">In review</option>
            <option value="quoted">Quoted</option>
            <option value="accepted">Accepted</option>
            <option value="expired">Expired</option>
            <option value="cancelled">Cancelled</option>
          </select>

          {canCreateRequest ? (
            <Link
              href={`${base}/shipments/new`}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>New quote request</span>
            </Link>
          ) : null}
        </div>
      </div>

      {listError ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {listError}
        </div>
      ) : null}

      {loadingDirectory ? (
        <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
          Searching workspace quotes...
        </div>
      ) : null}

      {filteredQuotes.length === 0 && !loadingDirectory ? (
        <div className="rounded-xl border border-border bg-white p-8 text-center">
          <FileText className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
          <h2 className="mt-3 text-base font-bold text-navy">No matching quotes found</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {quotes.length === 0
              ? "Start a new quote request or claim an existing guest request to see offers here."
              : "Adjust your search query or status filter."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredQuotes.map((quote) => {
            const latestOffer =
              quote.versions.find((v) => v.status === "accepted") ??
              quote.versions.find((v) => v.status === "issued") ??
              quote.versions[0]
            const cargo = quote.cargoItems[0]

            return (
              <Link
                key={quote.id}
                href={`${base}/quotes/${quote.id}`}
                className="block rounded-xl border border-border bg-white p-5 transition-colors hover:border-navy/40 hover:bg-slate-50/70"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-navy">{quote.reference}</span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold capitalize ${statusBadgeClass(quote.status)}`}
                      >
                        {quote.status.replace("_", " ")}
                      </span>
                      {quote.booking ? (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                          Booking {quote.booking.reference} ·{" "}
                          {quote.booking.status.replaceAll("_", " ")}
                        </span>
                      ) : null}
                    </div>

                    <div className="text-sm font-semibold text-navy">
                      {quote.origin} → {quote.destination}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {quote.service}
                      {quote.companyName ? ` · ${quote.companyName}` : ""}
                      {cargo
                        ? ` · ${cargo.goodsDescription} (${cargo.packageCount} pkg, ${cargo.grossWeightKg} kg)`
                        : ""}
                    </div>
                  </div>

                  <div className="text-right">
                    {latestOffer ? (
                      <>
                        <div className="text-sm font-bold text-navy">
                          {formatMoney(latestOffer.currency, latestOffer.totalAmountMinor)}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          v{latestOffer.versionNumber} · Valid until{" "}
                          {formatDate(latestOffer.validUntil)}
                        </div>
                      </>
                    ) : (
                      <div className="text-xs font-medium text-muted-foreground">
                        Awaiting operations offer
                      </div>
                    )}
                  </div>
                </div>
              </Link>
            )
          })}
          {activeNextCursor ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore || loadingDirectory}
                onClick={() => void handleLoadMore()}
                className="inline-flex min-h-11 items-center rounded-md border border-border bg-white px-5 py-2.5 text-xs font-bold text-navy hover:bg-slate-50 disabled:opacity-60"
              >
                {loadingMore ? "Loading older quotes..." : "Load more quotes"}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

export function NewQuoteRequestView({
  portal,
  activeCompanyId,
  customerOptions,
  canCreate,
  isQuoteType,
}: {
  readonly portal: "client" | "admin"
  readonly activeCompanyId: string | null
  readonly customerOptions: readonly { readonly companyId: string; readonly companyName: string }[]
  readonly canCreate: boolean
  readonly isQuoteType?: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const idempotencyKeyRef = useRef<string | null>(null)

  const [companyId, setCompanyId] = useState(activeCompanyId ?? customerOptions[0]?.companyId ?? "")
  const [origin, setOrigin] = useState("")
  const [destination, setDestination] = useState("")
  const [service, setService] = useState<ServiceMode>("Ocean freight")
  const [preferredDate, setPreferredDate] = useState("")
  const [goodsDescription, setGoodsDescription] = useState("")
  const [packageCount, setPackageCount] = useState("10")
  const [grossWeightKg, setGrossWeightKg] = useState("1000")
  const [lengthCm, setLengthCm] = useState("120")
  const [widthCm, setWidthCm] = useState("100")
  const [heightCm, setHeightCm] = useState("110")
  const [submitMode, setSubmitMode] = useState<"submit" | "draft">("submit")

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!canCreate) {
    return (
      <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
        Your current role has read-only quote access and cannot create new quote requests.
      </div>
    )
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (portal === "admin" && !companyId) {
      setError("Select an assigned customer company.")
      return
    }

    setSubmitting(true)
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateIdempotencyKey("quote-req")
    }
    try {
      const created = await webApiFetch<QuoteRequestView>("/quotes", {
        method: "POST",
        headers: {
          "Idempotency-Key": idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          ...(portal === "admin" ? { companyId } : {}),
          origin: origin.trim(),
          destination: destination.trim(),
          service,
          preferredDate: preferredDate.trim() || null,
          submitImmediately: submitMode === "submit",
          cargo: {
            goodsDescription: goodsDescription.trim(),
            packageCount: Number(packageCount),
            grossWeightKg: Number(grossWeightKg),
            lengthCm: Number(lengthCm),
            widthCm: Number(widthCm),
            heightCm: Number(heightCm),
          },
        }),
      })

      router.push(`${base}/quotes/${created.id}`)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to create quote request.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-6 rounded-xl border border-border bg-white p-6 sm:p-8"
    >
      <div>
        <h2 className="text-lg font-bold text-navy">
          {isQuoteType ? "Request a structured freight quote" : "New shipment quote request"}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Enter lane and cargo dimensions. Operations prepares a versioned commercial offer before a
          booking request is opened.
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {portal === "admin" ? (
        <div className="space-y-1.5">
          <label htmlFor="new-quote-company" className="block text-xs font-bold text-ink">
            Assigned customer company
          </label>
          <select
            id="new-quote-company"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            required
            className="min-h-11 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
          >
            {customerOptions.length === 0 ? (
              <option value="">No assigned customers available</option>
            ) : null}
            {customerOptions.map((option) => (
              <option key={option.companyId} value={option.companyId}>
                {option.companyName}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="new-quote-origin" className="block text-xs font-bold text-ink">
            Origin city or port
          </label>
          <input
            id="new-quote-origin"
            type="text"
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
            placeholder="Shanghai, CN"
            required
            className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new-quote-destination" className="block text-xs font-bold text-ink">
            Destination city or port
          </label>
          <input
            id="new-quote-destination"
            type="text"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder="Southampton, UK"
            required
            className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="new-quote-service" className="block text-xs font-bold text-ink">
            Freight service
          </label>
          <select
            id="new-quote-service"
            value={service}
            onChange={(e) => setService(e.target.value as ServiceMode)}
            className="min-h-11 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
          >
            {SERVICE_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new-quote-date" className="block text-xs font-bold text-ink">
            Target ready date (optional)
          </label>
          <input
            id="new-quote-date"
            type="date"
            value={preferredDate}
            onChange={(e) => setPreferredDate(e.target.value)}
            className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="new-quote-goods" className="block text-xs font-bold text-ink">
          Goods description
        </label>
        <input
          id="new-quote-goods"
          type="text"
          value={goodsDescription}
          onChange={(e) => setGoodsDescription(e.target.value)}
          placeholder="Industrial fasteners on Euro pallets"
          required
          className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="new-quote-packages" className="block text-xs font-bold text-ink">
            Packages
          </label>
          <input
            id="new-quote-packages"
            type="number"
            min={1}
            step={1}
            value={packageCount}
            onChange={(e) => setPackageCount(e.target.value)}
            required
            className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new-quote-weight" className="block text-xs font-bold text-ink">
            Gross weight (kg)
          </label>
          <input
            id="new-quote-weight"
            type="number"
            min={0.1}
            step="any"
            value={grossWeightKg}
            onChange={(e) => setGrossWeightKg(e.target.value)}
            required
            className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <label htmlFor="new-quote-length" className="block text-xs font-bold text-ink">
            Length (cm)
          </label>
          <input
            id="new-quote-length"
            type="number"
            min={1}
            step="any"
            value={lengthCm}
            onChange={(e) => setLengthCm(e.target.value)}
            required
            className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new-quote-width" className="block text-xs font-bold text-ink">
            Width (cm)
          </label>
          <input
            id="new-quote-width"
            type="number"
            min={1}
            step="any"
            value={widthCm}
            onChange={(e) => setWidthCm(e.target.value)}
            required
            className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new-quote-height" className="block text-xs font-bold text-ink">
            Height (cm)
          </label>
          <input
            id="new-quote-height"
            type="number"
            min={1}
            step="any"
            value={heightCm}
            onChange={(e) => setHeightCm(e.target.value)}
            required
            className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        {portal === "client" ? (
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 font-semibold text-navy">
              <input
                type="radio"
                name="submitMode"
                checked={submitMode === "submit"}
                onChange={() => setSubmitMode("submit")}
              />
              <span>Submit to operations</span>
            </label>
            <label className="flex items-center gap-1.5 font-semibold text-muted-foreground">
              <input
                type="radio"
                name="submitMode"
                checked={submitMode === "draft"}
                onChange={() => setSubmitMode("draft")}
              />
              <span>Save as draft</span>
            </label>
          </div>
        ) : (
          <div />
        )}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-6 py-2.5 text-sm font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
        >
          <span>
            {submitting
              ? "Saving request..."
              : submitMode === "draft"
                ? "Save quote draft"
                : "Submit quote request"}
          </span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
      </div>
    </form>
  )
}

export function QuoteDetailView({
  portal,
  initialQuote,
  canEditCustomerDraft,
  canAcceptQuote,
  canEditPricing,
  canViewInternalMargins,
  canApproveLoss = false,
  currentUserId,
  lossPolicyTerms = null,
}: {
  readonly portal: "client" | "admin"
  readonly initialQuote: QuoteRequestView
  readonly canEditCustomerDraft: boolean
  readonly canAcceptQuote: boolean
  readonly canEditPricing: boolean
  readonly canViewInternalMargins: boolean
  readonly canApproveLoss?: boolean
  readonly currentUserId?: string
  readonly lossPolicyTerms?: {
    readonly companySharePercent: number
    readonly termsSummary: string
  } | null
}) {
  const router = useRouter()
  const [quoteOverride, setQuoteOverride] = useState<QuoteRequestView | null>(null)
  const [submittingAction, setSubmittingAction] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [lossApprovalReasonByVersion, setLossApprovalReasonByVersion] = useState<
    Record<string, string>
  >({})

  const quote = quoteOverride ?? initialQuote
  const initialCargo = initialQuote.cargoItems[0]
  const [draftOrigin, setDraftOrigin] = useState(initialQuote.origin)
  const [draftDestination, setDraftDestination] = useState(initialQuote.destination)
  const [draftService, setDraftService] = useState<ServiceMode>(
    (SERVICE_MODES as readonly string[]).includes(initialQuote.service)
      ? (initialQuote.service as ServiceMode)
      : "Ocean freight",
  )
  const [draftPreferredDate, setDraftPreferredDate] = useState(
    initialQuote.preferredDate ? formatDate(initialQuote.preferredDate) : "",
  )
  const [draftGoods, setDraftGoods] = useState(initialCargo?.goodsDescription ?? "")
  const [draftPackages, setDraftPackages] = useState(String(initialCargo?.packageCount ?? 1))
  const [draftWeightKg, setDraftWeightKg] = useState(String(initialCargo?.grossWeightKg ?? 100))
  const [draftLengthCm, setDraftLengthCm] = useState(String(initialCargo?.lengthCm ?? 60))
  const [draftWidthCm, setDraftWidthCm] = useState(String(initialCargo?.widthCm ?? 40))
  const [draftHeightCm, setDraftHeightCm] = useState(String(initialCargo?.heightCm ?? 40))

  const submitDraftKeyRef = useRef<string | null>(null)
  const acceptKeysRef = useRef<Record<string, string>>({})

  const cargo = quote.cargoItems[0]

  async function handleSaveOrSubmitDraft(submit: boolean) {
    setActionError(null)
    setActionMessage(null)
    setSubmittingAction(true)
    if (submit && !submitDraftKeyRef.current) {
      submitDraftKeyRef.current = generateIdempotencyKey("quote-submit")
    }
    try {
      const updated = await webApiFetch<QuoteRequestView>(`/quotes/${quote.id}`, {
        method: "PATCH",
        ...(submit && submitDraftKeyRef.current
          ? { headers: { "Idempotency-Key": submitDraftKeyRef.current } }
          : {}),
        body: JSON.stringify({
          origin: draftOrigin.trim(),
          destination: draftDestination.trim(),
          service: draftService,
          preferredDate: draftPreferredDate.trim() || null,
          submit,
          ...(cargo
            ? {
                cargo: {
                  goodsDescription: draftGoods.trim(),
                  packageCount: Number(draftPackages),
                  grossWeightKg: Number(draftWeightKg),
                  lengthCm: Number(draftLengthCm),
                  widthCm: Number(draftWidthCm),
                  heightCm: Number(draftHeightCm),
                },
              }
            : {}),
        }),
      })
      setQuoteOverride(updated)
      setActionMessage(submit ? "Quote request submitted to operations." : "Quote draft updated.")
      router.refresh()
    } catch (caught) {
      setActionError(
        caught instanceof WebApiError ? caught.message : "Unable to update draft quote.",
      )
    } finally {
      setSubmittingAction(false)
    }
  }

  async function handleApproveLoss(versionId: string) {
    const reason = (lossApprovalReasonByVersion[versionId] ?? "").trim()
    if (reason.length < 5) {
      setActionError("Enter a finance approval reason (at least 5 characters).")
      return
    }
    setActionError(null)
    setActionMessage(null)
    setSubmittingAction(true)
    try {
      await webApiFetch(`/quotes/${quote.id}/versions/${versionId}/approve-loss`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      })
      const refreshed = await webApiFetch<QuoteRequestView>(`/quotes/${quote.id}`)
      setQuoteOverride(refreshed)
      setActionMessage("Loss-making quote version approved by finance.")
      router.refresh()
    } catch (caught) {
      setActionError(
        caught instanceof WebApiError ? caught.message : "Unable to approve loss-making quote.",
      )
    } finally {
      setSubmittingAction(false)
    }
  }

  async function handleAcceptOffer(versionId: string) {
    setActionError(null)
    setActionMessage(null)
    setSubmittingAction(true)
    if (!acceptKeysRef.current[versionId]) {
      acceptKeysRef.current[versionId] = generateIdempotencyKey(`accept-${versionId}`)
    }
    try {
      const result = await webApiFetch<{
        bookingId: string
        reference: string
        status: "awaiting_carrier_confirmation"
        quoteId: string
        versionId: string
        currency: string
        agreedSellingMinor: number
      }>(`/quotes/${quote.id}/accept`, {
        method: "POST",
        headers: {
          "Idempotency-Key": acceptKeysRef.current[versionId],
        },
        body: JSON.stringify({ versionId }),
      })

      const refreshed = await webApiFetch<QuoteRequestView>(`/quotes/${quote.id}`)
      setQuoteOverride(refreshed)
      setActionMessage(
        `Offer accepted. Booking request ${result.reference} opened (${result.status.replaceAll("_", " ")}).`,
      )
      router.refresh()
    } catch (caught) {
      setActionError(
        caught instanceof WebApiError ? caught.message : "Unable to accept quote offer.",
      )
    } finally {
      setSubmittingAction(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Route & reference header card (WORKSPACE-DESIGN.md) */}
      <div className="rounded-xl border border-border bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
                {quote.reference}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold capitalize ${statusBadgeClass(quote.status)}`}
              >
                {quote.status.replace("_", " ")}
              </span>
            </div>
            <h2 className="text-2xl font-bold text-navy">
              {quote.origin} → {quote.destination}
            </h2>
            <p className="text-xs text-muted-foreground">
              {quote.service}
              {quote.companyName ? ` · ${quote.companyName}` : ""}
              {quote.preferredDate ? ` · Target ready ${formatDate(quote.preferredDate)}` : ""}
            </p>
          </div>

          {portal === "admin" &&
          canEditPricing &&
          (quote.status === "submitted" ||
            quote.status === "in_review" ||
            quote.status === "quoted") ? (
            <Link
              href={`/admin/quotes/${quote.id}/edit`}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Prepare or revise offer</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </div>

      {actionError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      ) : null}

      {actionMessage ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
          <span>{actionMessage}</span>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.9fr]">
        <div className="space-y-6">
          {quote.booking ? (
            <div
              className={`rounded-xl border p-5 ${
                quote.booking.status === "confirmed"
                  ? "border-emerald-300 bg-emerald-50"
                  : quote.booking.status === "rejected" || quote.booking.status === "cancelled"
                    ? "border-red-300 bg-red-50"
                    : "border-amber-300 bg-amber-50"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold tracking-wider text-navy uppercase">
                    Booking record
                  </p>
                  <h3 className="mt-1 text-lg font-bold text-navy">{quote.booking.reference}</h3>
                </div>
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-bold ${statusBadgeClass(quote.booking.status)}`}
                >
                  {formatBookingStatusLabel(quote.booking.status)}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-navy">
                Agreed offer total:{" "}
                <strong>
                  {formatMoney(quote.booking.currency, quote.booking.agreedSellingMinor)}
                </strong>
                .{" "}
                {quote.booking.status === "confirmed"
                  ? "Carrier confirmation has been recorded and a shipment workspace is active."
                  : quote.booking.status === "rejected"
                    ? "Carrier confirmation was rejected. Review the booking details for next steps."
                    : quote.booking.status === "cancelled"
                      ? "This booking request has been cancelled."
                      : "This record is a submitted booking request awaiting operations and carrier confirmation — not an issued carrier confirmation yet."}
              </p>
              <div className="mt-3">
                <Link
                  href={`/${portal}/bookings/${quote.booking.id}`}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-navy px-3.5 py-1.5 text-xs font-bold text-white hover:bg-navy-deep"
                >
                  <span>Open booking {quote.booking.reference}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          ) : null}

          {quote.status === "draft" && canEditCustomerDraft ? (
            <div className="space-y-4 rounded-xl border border-border bg-white p-6">
              <h3 className="text-base font-bold text-navy">Edit draft before submission</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="draft-origin" className="text-xs font-bold text-navy">
                    Origin
                  </label>
                  <input
                    id="draft-origin"
                    type="text"
                    value={draftOrigin}
                    onChange={(e) => setDraftOrigin(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="draft-destination" className="text-xs font-bold text-navy">
                    Destination
                  </label>
                  <input
                    id="draft-destination"
                    type="text"
                    value={draftDestination}
                    onChange={(e) => setDraftDestination(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="draft-service" className="text-xs font-bold text-navy">
                    Freight service
                  </label>
                  <select
                    id="draft-service"
                    value={draftService}
                    onChange={(e) => setDraftService(e.target.value as ServiceMode)}
                    className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
                  >
                    {SERVICE_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="draft-date" className="text-xs font-bold text-navy">
                    Target ready date
                  </label>
                  <input
                    id="draft-date"
                    type="date"
                    value={draftPreferredDate}
                    onChange={(e) => setDraftPreferredDate(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="draft-goods" className="text-xs font-bold text-navy">
                  Goods description
                </label>
                <input
                  id="draft-goods"
                  type="text"
                  value={draftGoods}
                  onChange={(e) => setDraftGoods(e.target.value)}
                  className="min-h-10 w-full rounded-md border border-border px-3 text-sm"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-5">
                <div className="space-y-1">
                  <label htmlFor="draft-packages" className="text-xs font-bold text-navy">
                    Packages
                  </label>
                  <input
                    id="draft-packages"
                    type="number"
                    min={1}
                    value={draftPackages}
                    onChange={(e) => setDraftPackages(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="draft-weight" className="text-xs font-bold text-navy">
                    Weight (kg)
                  </label>
                  <input
                    id="draft-weight"
                    type="number"
                    min={0.1}
                    step="0.1"
                    value={draftWeightKg}
                    onChange={(e) => setDraftWeightKg(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="draft-length" className="text-xs font-bold text-navy">
                    Length (cm)
                  </label>
                  <input
                    id="draft-length"
                    type="number"
                    min={1}
                    step="0.1"
                    value={draftLengthCm}
                    onChange={(e) => setDraftLengthCm(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="draft-width" className="text-xs font-bold text-navy">
                    Width (cm)
                  </label>
                  <input
                    id="draft-width"
                    type="number"
                    min={1}
                    step="0.1"
                    value={draftWidthCm}
                    onChange={(e) => setDraftWidthCm(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="draft-height" className="text-xs font-bold text-navy">
                    Height (cm)
                  </label>
                  <input
                    id="draft-height"
                    type="number"
                    min={1}
                    step="0.1"
                    value={draftHeightCm}
                    onChange={(e) => setDraftHeightCm(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-border px-2.5 text-sm"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={submittingAction}
                  onClick={() => handleSaveOrSubmitDraft(false)}
                  className="inline-flex min-h-10 items-center rounded-md border border-border px-4 py-2 text-xs font-bold text-navy"
                >
                  Save draft changes
                </button>
                <button
                  type="button"
                  disabled={submittingAction}
                  onClick={() => handleSaveOrSubmitDraft(true)}
                  className="inline-flex min-h-10 items-center rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep hover:bg-orange-hover"
                >
                  Submit to operations
                </button>
              </div>
            </div>
          ) : null}

          <div className="space-y-4">
            <h3 className="text-base font-bold text-navy">Quote offers & versions</h3>
            {quote.versions.length === 0 ? (
              <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
                No commercial quote offer has been issued yet. Operations will notify your team when
                pricing is ready.
              </div>
            ) : (
              quote.versions.map((version) => {
                const expired = isVersionExpired(version)
                const acceptable =
                  canAcceptQuote &&
                  !quote.booking &&
                  quote.status === "quoted" &&
                  version.status === "issued" &&
                  !expired

                return (
                  <div
                    key={version.id}
                    className="space-y-4 rounded-xl border border-border bg-white p-6"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-navy">
                          Offer v{version.versionNumber}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold capitalize ${statusBadgeClass(expired && version.status === "issued" ? "expired" : version.status)}`}
                        >
                          {expired && version.status === "issued" ? "expired" : version.status}
                        </span>
                      </div>
                      <div className="text-right">
                        <div className="text-lg font-bold text-navy">
                          {formatMoney(version.currency, version.totalAmountMinor)}
                        </div>
                        <div className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
                          <Clock className="size-3.5" aria-hidden="true" />
                          <span>Valid until {formatDate(version.validUntil)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border text-muted-foreground">
                            <th className="pb-2 font-semibold">Charge item</th>
                            <th className="pb-2 font-semibold">Category</th>
                            <th className="pb-2 text-right font-semibold">Selling price</th>
                            {canViewInternalMargins ? (
                              <th className="pb-2 text-right font-semibold">Est. carrier cost</th>
                            ) : null}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {version.chargeLines.map((line) => (
                            <tr key={line.id}>
                              <td className="py-2 font-medium text-navy">{line.label}</td>
                              <td className="py-2 text-muted-foreground capitalize">
                                {line.category}
                              </td>
                              <td className="py-2 text-right font-semibold text-navy">
                                {formatMoney(version.currency, line.amountMinor)}
                              </td>
                              {canViewInternalMargins ? (
                                <td className="py-2 text-right text-muted-foreground">
                                  {formatMoney(version.currency, line.estimatedCostMinor ?? 0)}
                                </td>
                              ) : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {version.customerNote ? (
                      <div className="rounded-lg border border-border bg-surface p-3 text-xs text-navy">
                        <span className="font-bold">Commercial terms: </span>
                        <span>{version.customerNote}</span>
                      </div>
                    ) : null}

                    {canViewInternalMargins &&
                    typeof version.estimatedCarrierCostMinor === "number" ? (
                      <div className="space-y-1 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950">
                        <div className="font-bold">Internal operations pricing snapshot</div>
                        <div>
                          Estimated carrier cost:{" "}
                          <strong>
                            {formatMoney(version.currency, version.estimatedCarrierCostMinor)}
                          </strong>{" "}
                          · Estimated margin:{" "}
                          <strong>
                            {formatMoney(
                              version.currency,
                              version.totalAmountMinor - version.estimatedCarrierCostMinor,
                            )}
                          </strong>
                        </div>
                        {version.internalNote ? (
                          <div>Internal note: {version.internalNote}</div>
                        ) : null}
                        {version.lossApprovalStatus &&
                        version.lossApprovalStatus !== "not_required" ? (
                          <div className="mt-1 font-semibold">
                            Loss-making approval status:{" "}
                            <span className="uppercase">{version.lossApprovalStatus}</span>
                            {version.lossApprovalReason ? ` · ${version.lossApprovalReason}` : ""}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {canApproveLoss &&
                    version.status === "draft" &&
                    version.lossApprovalStatus === "pending" &&
                    version.createdById !== currentUserId ? (
                      <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs">
                        <p className="font-bold text-amber-950">
                          Independent finance approval required before operations can issue this
                          loss-making offer.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="text"
                            aria-label="Finance approval reason"
                            value={lossApprovalReasonByVersion[version.id] ?? ""}
                            onChange={(e) =>
                              setLossApprovalReasonByVersion((prev) => ({
                                ...prev,
                                [version.id]: e.target.value,
                              }))
                            }
                            placeholder="Strategic lane retention / approved margin exception"
                            className="min-h-9 flex-1 rounded border border-border bg-white px-2.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={submittingAction}
                            onClick={() => void handleApproveLoss(version.id)}
                            className="min-h-9 rounded-md bg-navy px-3 py-1.5 font-bold text-white"
                          >
                            Approve loss quote
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {acceptable ? (
                      <div className="space-y-3 border-t border-border pt-3">
                        <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-navy">
                          <span className="font-bold">
                            Cargo loss-sharing policy before booking:{" "}
                          </span>
                          {lossPolicyTerms
                            ? `${lossPolicyTerms.companySharePercent}% company share on verified claims — ${lossPolicyTerms.termsSummary}`
                            : "Standard claim review terms apply; active policy percentage must be configured before claim payout approvals."}
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={submittingAction}
                            onClick={() => handleAcceptOffer(version.id)}
                            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
                          >
                            <span>
                              {submittingAction ? "Creating booking request..." : "Accept quote"}
                            </span>
                            <ArrowRight className="size-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )
              })
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border border-border bg-white p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-navy">
              <Package className="size-4 text-orange-text" aria-hidden="true" />
              <span>Cargo specification</span>
            </div>
            {cargo ? (
              <dl className="mt-4 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Goods</dt>
                  <dd className="text-right font-semibold text-navy">{cargo.goodsDescription}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Packages</dt>
                  <dd className="font-semibold text-navy">{cargo.packageCount}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Gross weight</dt>
                  <dd className="font-semibold text-navy">
                    {cargo.grossWeightKg} {cargo.weightUnit}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Dimensions</dt>
                  <dd className="font-semibold text-navy">
                    {cargo.lengthCm} × {cargo.widthCm} × {cargo.heightCm} {cargo.dimensionUnit}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-3 text-xs text-muted-foreground">No cargo snapshot recorded.</p>
            )}
          </div>

          <div className="rounded-xl border border-border bg-white p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-navy">
              <Route className="size-4 text-orange-text" aria-hidden="true" />
              <span>Planned route legs</span>
            </div>
            <div className="mt-3 space-y-2">
              {quote.routeLegs.map((leg) => (
                <div
                  key={leg.id}
                  className="rounded-lg border border-border bg-surface px-3 py-2 text-xs"
                >
                  <div className="font-bold text-navy">
                    Leg {leg.sequence}: {leg.origin} → {leg.destination}
                  </div>
                  <div className="text-muted-foreground">{leg.service}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

interface EditorLineRow {
  readonly key: string
  readonly label: string
  readonly category: QuoteChargeCategory
  readonly sellingMajor: string
  readonly costMajor: string
}

function defaultValidUntilDate(): string {
  return new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

export function QuotePricingEditorView({
  quote,
  canEditPricing,
}: {
  readonly quote: QuoteRequestView
  readonly canEditPricing: boolean
}) {
  const router = useRouter()
  const existingDraft = quote.versions.find((v) => v.status === "draft") ?? null
  const seedVersion = existingDraft ?? quote.versions[0] ?? null
  const [draftVersionId, setDraftVersionId] = useState<string | null>(existingDraft?.id ?? null)

  const [currency, setCurrency] = useState(seedVersion?.currency ?? "USD")
  const [validUntil, setValidUntil] = useState(
    seedVersion ? formatDate(seedVersion.validUntil) : defaultValidUntilDate(),
  )
  const [customerNote, setCustomerNote] = useState(seedVersion?.customerNote ?? "")
  const [internalNote, setInternalNote] = useState(seedVersion?.internalNote ?? "")
  const [lines, setLines] = useState<readonly EditorLineRow[]>(
    seedVersion && seedVersion.chargeLines.length > 0
      ? seedVersion.chargeLines.map((line, index) => ({
          key: `${line.id}-${index}`,
          label: line.label,
          category: line.category,
          sellingMajor: (line.amountMinor / 100).toFixed(2),
          costMajor: ((line.estimatedCostMinor ?? 0) / 100).toFixed(2),
        }))
      : [
          {
            key: "line-0",
            label: `${quote.service} base haul`,
            category: "freight",
            sellingMajor: "1850.00",
            costMajor: "1450.00",
          },
        ],
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!canEditPricing) {
    return (
      <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
        Only authorized operations specialists can create or issue commercial quote offers.
      </div>
    )
  }

  if (quote.status === "draft") {
    return (
      <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
        This quote request is still an unsubmitted customer draft and cannot receive pricing until
        the customer submits it.
      </div>
    )
  }

  if (quote.status === "accepted" || quote.status === "cancelled" || quote.status === "expired") {
    return (
      <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
        This quote is {quote.status} and cannot receive new offer revisions.
      </div>
    )
  }

  const parsedLines = lines.map((line) => ({
    label: line.label.trim(),
    category: line.category,
    amountMinor: parseMajorToMinor(line.sellingMajor),
    estimatedCostMinor: parseMajorToMinor(line.costMajor),
  }))

  const totalSellingMinor = parsedLines.reduce((sum, l) => sum + l.amountMinor, 0)
  const totalCostMinor = parsedLines.reduce((sum, l) => sum + l.estimatedCostMinor, 0)
  const isLossMaking = totalCostMinor > totalSellingMinor
  const hasIndependentLossApproval =
    !isLossMaking ||
    (existingDraft?.id === draftVersionId &&
      existingDraft?.lossApprovalStatus === "approved" &&
      existingDraft?.totalAmountMinor === totalSellingMinor &&
      existingDraft?.estimatedCarrierCostMinor === totalCostMinor)

  async function saveOrIssue(shouldIssue: boolean) {
    setError(null)
    if (parsedLines.some((line) => line.label.length < 2)) {
      setError("Every charge line requires a descriptive label.")
      return
    }
    setSaving(true)
    try {
      const payload = {
        currency,
        validUntil: `${validUntil}T23:59:59.000Z`,
        customerNote: customerNote.trim() || null,
        internalNote: internalNote.trim() || null,
        chargeLines: parsedLines,
      }

      const savedVersion = draftVersionId
        ? await webApiFetch<QuoteVersionPublic>(`/quotes/${quote.id}/versions/${draftVersionId}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await webApiFetch<QuoteVersionPublic>(`/quotes/${quote.id}/versions`, {
            method: "POST",
            body: JSON.stringify(payload),
          })

      if (!draftVersionId) {
        setDraftVersionId(savedVersion.id)
      }

      if (shouldIssue) {
        await webApiFetch<QuoteRequestView>(
          `/quotes/${quote.id}/versions/${savedVersion.id}/issue`,
          {
            method: "POST",
          },
        )
      }

      router.push(`/admin/quotes/${quote.id}`)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to save quote pricing.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold tracking-wider text-orange-text uppercase">
              {quote.reference}
            </p>
            <h2 className="mt-1 text-xl font-bold text-navy">
              {quote.origin} → {quote.destination}
            </h2>
            <p className="text-xs text-muted-foreground">
              {quote.service}
              {quote.companyName ? ` · ${quote.companyName}` : ""}
            </p>
          </div>
          <Link
            href={`/admin/quotes/${quote.id}`}
            className="inline-flex min-h-10 items-center rounded-md border border-border px-4 py-2 text-xs font-bold text-navy"
          >
            Back to quote detail
          </Link>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      <div className="space-y-6 rounded-xl border border-border bg-white p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="editor-currency" className="text-xs font-bold text-navy">
              Offer currency
            </label>
            <select
              id="editor-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="min-h-11 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
            >
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="EUR">EUR</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="editor-valid-until" className="text-xs font-bold text-navy">
              Offer valid until
            </label>
            <input
              id="editor-valid-until"
              type="date"
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
              className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-navy">Charge lines & estimated carrier cost</h3>
            <button
              type="button"
              onClick={() =>
                setLines((prev) => [
                  ...prev,
                  {
                    key: `line-${Date.now()}-${prev.length}`,
                    label: "",
                    category: "additional",
                    sellingMajor: "0.00",
                    costMajor: "0.00",
                  },
                ])
              }
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-bold text-navy"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add charge line</span>
            </button>
          </div>

          <div className="space-y-3">
            {lines.map((row, index) => (
              <div
                key={row.key}
                className="grid items-end gap-3 rounded-lg border border-border p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"
              >
                <div className="space-y-1">
                  <label
                    htmlFor={`line-label-${index}`}
                    className="text-[11px] font-bold text-navy"
                  >
                    Description
                  </label>
                  <input
                    id={`line-label-${index}`}
                    type="text"
                    value={row.label}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((item) =>
                          item.key === row.key ? { ...item, label: e.target.value } : item,
                        ),
                      )
                    }
                    className="min-h-10 w-full rounded-md border border-border px-2.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`line-category-${index}`}
                    className="text-[11px] font-bold text-navy"
                  >
                    Category
                  </label>
                  <select
                    id={`line-category-${index}`}
                    value={row.category}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((item) =>
                          item.key === row.key
                            ? { ...item, category: e.target.value as QuoteChargeCategory }
                            : item,
                        ),
                      )
                    }
                    className="min-h-10 w-full rounded-md border border-border bg-white px-2 text-xs"
                  >
                    {QUOTE_CHARGE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`line-selling-${index}`}
                    className="text-[11px] font-bold text-navy"
                  >
                    Selling ({currency})
                  </label>
                  <input
                    id={`line-selling-${index}`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={row.sellingMajor}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((item) =>
                          item.key === row.key ? { ...item, sellingMajor: e.target.value } : item,
                        ),
                      )
                    }
                    className="min-h-10 w-full rounded-md border border-border px-2.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={`line-cost-${index}`} className="text-[11px] font-bold text-navy">
                    Est. carrier cost
                  </label>
                  <input
                    id={`line-cost-${index}`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={row.costMajor}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((item) =>
                          item.key === row.key ? { ...item, costMajor: e.target.value } : item,
                        ),
                      )
                    }
                    className="min-h-10 w-full rounded-md border border-border px-2.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  aria-label="Remove charge line"
                  disabled={lines.length <= 1}
                  onClick={() => setLines((prev) => prev.filter((item) => item.key !== row.key))}
                  className="inline-flex min-h-10 items-center justify-center rounded-md border border-border px-2.5 text-muted-foreground hover:text-red-700 disabled:opacity-40"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-4 rounded-lg border border-border bg-surface p-4 text-xs sm:grid-cols-3">
          <div>
            <span className="text-muted-foreground">Customer selling total</span>
            <p className="mt-1 text-base font-bold text-navy">
              {formatMoney(currency, totalSellingMinor)}
            </p>
          </div>
          <div>
            <span className="text-muted-foreground">Estimated carrier cost (internal)</span>
            <p className="mt-1 text-base font-bold text-navy">
              {formatMoney(currency, totalCostMinor)}
            </p>
          </div>
          <div>
            <span className="text-muted-foreground">Estimated gross margin</span>
            <p className="mt-1 text-base font-bold text-navy">
              {formatMoney(currency, totalSellingMinor - totalCostMinor)}
            </p>
          </div>
        </div>

        {isLossMaking ? (
          <div
            role="status"
            className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-950"
          >
            {hasIndependentLossApproval
              ? "Negative-margin offer has independent finance approval and is ready to issue."
              : "Negative gross margin detected. Save this draft version and obtain independent finance approval on the quote detail page before issuing."}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="editor-customer-note" className="text-xs font-bold text-navy">
              Customer note (visible to customer)
            </label>
            <textarea
              id="editor-customer-note"
              rows={3}
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              placeholder="Port cutoff terms, transit window, customs exclusions..."
              className="w-full rounded-md border border-border p-3 text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="editor-internal-note" className="text-xs font-bold text-navy">
              Internal staff note (hidden from customers)
            </label>
            <textarea
              id="editor-internal-note"
              rows={3}
              value={internalNote}
              onChange={(e) => setInternalNote(e.target.value)}
              placeholder="Carrier rate ref, target net margin notes..."
              className="w-full rounded-md border border-border p-3 text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-3 border-t border-border pt-4">
          <button
            type="button"
            disabled={saving}
            onClick={() => saveOrIssue(false)}
            className="inline-flex min-h-11 items-center rounded-md border border-border px-5 py-2.5 text-xs font-bold text-navy disabled:opacity-60"
          >
            Save draft version
          </button>
          <button
            type="button"
            disabled={saving || !hasIndependentLossApproval}
            onClick={() => saveOrIssue(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-6 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
          >
            <span>{saving ? "Issuing quote..." : "Issue quote to customer"}</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
