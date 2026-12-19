"use client"

import { zodResolver } from "@hookform/resolvers/zod"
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
import { useEffect, useMemo, useRef, useState } from "react"
import { useFieldArray, useForm, useWatch } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { FormSelectField, FormTextareaField, FormTextField } from "@/components/ui/form-field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { SERVICE_MODES } from "@/contracts/common"
import {
  cargoItemInputSchema,
  createQuoteRequestSchema,
  QUOTE_CHARGE_CATEGORIES,
} from "@/contracts/quotes"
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
    <div className="flex flex-col gap-6">
      {portal === "client" && pendingClaimToken ? (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-navy">Guest quote ready to claim</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Attach your saved guest quote request to your verified active company workspace.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  disabled={claiming}
                  onClick={handleClaimQuote}
                  className="min-h-10 gap-2 px-4 text-xs font-bold text-navy-deep"
                >
                  <span>{claiming ? "Claiming quote..." : "Claim guest quote"}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setClaimDismissed(true)
                    setStoredClaimToken(null)
                    if (typeof window !== "undefined") {
                      window.sessionStorage.removeItem(GUEST_QUOTE_CLAIM_STORAGE_KEY)
                    }
                  }}
                  className="min-h-10 bg-white px-3 text-xs font-semibold text-navy"
                >
                  Dismiss
                </Button>
              </div>
            </div>
            {claimError ? (
              <p role="alert" className="mt-3 text-xs font-semibold text-red-700">
                {claimError}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {claimMessage ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
          <span>{claimMessage}</span>
        </div>
      ) : null}

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="relative min-w-[240px] flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label="Search quotes"
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search by reference, port, company, or cargo..."
              className="min-h-11 pr-3 pl-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="quote-status-filter" className="sr-only">
              Filter by quote status
            </Label>
            <Select
              id="quote-status-filter"
              value={statusFilter}
              onChange={(e) => handleStatusChange(e.target.value as "all" | QuoteRequestStatus)}
              className="min-h-11 w-auto px-3 py-2 text-xs font-semibold text-navy"
            >
              <option value="all">All statuses</option>
              <option value="draft">Draft</option>
              <option value="submitted">Submitted</option>
              <option value="in_review">In review</option>
              <option value="quoted">Quoted</option>
              <option value="accepted">Accepted</option>
              <option value="expired">Expired</option>
              <option value="cancelled">Cancelled</option>
            </Select>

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
        </CardContent>
      </Card>

      {listError ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {listError}
        </div>
      ) : null}

      {loadingDirectory ? (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            Searching workspace quotes...
          </CardContent>
        </Card>
      ) : null}

      {filteredQuotes.length === 0 && !loadingDirectory ? (
        <Card>
          <CardContent className="p-8 text-center">
            <FileText className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No matching quotes found</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {quotes.length === 0
                ? "Start a new quote request or claim an existing guest request to see offers here."
                : "Adjust your search query or status filter."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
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
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-navy">{quote.reference}</span>
                      <Badge
                        variant="outline"
                        className={`text-[11px] font-bold capitalize ${statusBadgeClass(quote.status)}`}
                      >
                        {quote.status.replace("_", " ")}
                      </Badge>
                      {quote.booking ? (
                        <Badge
                          variant="outline"
                          className="border-amber-200 bg-amber-50 text-[11px] font-bold text-amber-900"
                        >
                          Booking {quote.booking.reference} ·{" "}
                          {quote.booking.status.replaceAll("_", " ")}
                        </Badge>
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
              <Button
                type="button"
                variant="outline"
                disabled={loadingMore || loadingDirectory}
                onClick={() => void handleLoadMore()}
                className="min-h-11 bg-white px-5 text-xs font-bold text-navy"
              >
                {loadingMore ? "Loading older quotes..." : "Load more quotes"}
              </Button>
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
  const [error, setError] = useState<string | null>(null)

  const {
    control,
    handleSubmit,
    setValue,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof createQuoteRequestSchema>,
    unknown,
    z.output<typeof createQuoteRequestSchema>
  >({
    resolver: zodResolver(createQuoteRequestSchema),
    defaultValues: {
      companyId:
        portal === "admin" ? (activeCompanyId ?? customerOptions[0]?.companyId ?? "") : undefined,
      origin: "",
      destination: "",
      service: "Ocean freight",
      preferredDate: "",
      submitImmediately: true,
      cargo: {
        goodsDescription: "",
        packageCount: 10,
        grossWeightKg: 1000,
        lengthCm: 120,
        widthCm: 100,
        heightCm: 110,
      },
    },
  })

  const submitImmediately = useWatch({ control, name: "submitImmediately" }) ?? true

  if (!canCreate) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Your current role has read-only quote access and cannot create new quote requests.
        </CardContent>
      </Card>
    )
  }

  async function onSubmit(values: z.output<typeof createQuoteRequestSchema>) {
    setError(null)
    if (portal === "admin" && !values.companyId) {
      setError("Select an assigned customer company.")
      return
    }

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
          ...(portal === "admin" ? { companyId: values.companyId } : {}),
          origin: values.origin.trim(),
          destination: values.destination.trim(),
          service: values.service,
          preferredDate: values.preferredDate?.trim() || null,
          submitImmediately: values.submitImmediately,
          cargo: values.cargo,
        }),
      })

      router.push(`${base}/quotes/${created.id}`)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof WebApiError ? caught.message : "Unable to create quote request.")
    }
  }

  return (
    <Card>
      <CardContent className="p-6 sm:p-8">
        <form
          onSubmit={(event) => void handleSubmit(onSubmit)(event)}
          className="flex flex-col gap-6"
        >
          <div>
            <h2 className="text-lg font-bold text-navy">
              {isQuoteType ? "Request a structured freight quote" : "New shipment quote request"}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Enter lane and cargo dimensions. Operations prepares a versioned commercial offer
              before a booking request is opened.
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
            <FormSelectField
              id="new-quote-company"
              control={control}
              name="companyId"
              label="Assigned customer company"
              required
              labelClassName="text-xs font-bold text-ink"
              options={[
                ...(customerOptions.length === 0
                  ? [{ value: "", label: "No assigned customers available" }]
                  : []),
                ...customerOptions.map((option) => ({
                  value: option.companyId,
                  label: option.companyName,
                })),
              ]}
            />
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <FormTextField
              id="new-quote-origin"
              control={control}
              name="origin"
              label="Origin city or port"
              placeholder="Shanghai, CN"
              required
              labelClassName="text-xs font-bold text-ink"
            />
            <FormTextField
              id="new-quote-destination"
              control={control}
              name="destination"
              label="Destination city or port"
              placeholder="Southampton, UK"
              required
              labelClassName="text-xs font-bold text-ink"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormSelectField
              id="new-quote-service"
              control={control}
              name="service"
              label="Freight service"
              labelClassName="text-xs font-bold text-ink"
              options={SERVICE_MODES.map((mode) => ({ value: mode, label: mode }))}
            />
            <FormTextField
              id="new-quote-date"
              control={control}
              name="preferredDate"
              type="date"
              label="Target ready date (optional)"
              labelClassName="text-xs font-bold text-ink"
            />
          </div>

          <FormTextField
            id="new-quote-goods"
            control={control}
            name="cargo.goodsDescription"
            label="Goods description"
            placeholder="Industrial fasteners on Euro pallets"
            required
            labelClassName="text-xs font-bold text-ink"
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <FormTextField
              id="new-quote-packages"
              control={control}
              name="cargo.packageCount"
              type="number"
              min={1}
              step={1}
              label="Packages"
              required
              labelClassName="text-xs font-bold text-ink"
            />
            <FormTextField
              id="new-quote-weight"
              control={control}
              name="cargo.grossWeightKg"
              type="number"
              min={0.1}
              step="any"
              label="Gross weight (kg)"
              required
              labelClassName="text-xs font-bold text-ink"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <FormTextField
              id="new-quote-length"
              control={control}
              name="cargo.lengthCm"
              type="number"
              min={1}
              step="any"
              label="Length (cm)"
              required
              labelClassName="text-xs font-bold text-ink"
            />
            <FormTextField
              id="new-quote-width"
              control={control}
              name="cargo.widthCm"
              type="number"
              min={1}
              step="any"
              label="Width (cm)"
              required
              labelClassName="text-xs font-bold text-ink"
            />
            <FormTextField
              id="new-quote-height"
              control={control}
              name="cargo.heightCm"
              type="number"
              min={1}
              step="any"
              label="Height (cm)"
              required
              labelClassName="text-xs font-bold text-ink"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            {portal === "client" ? (
              <div className="flex items-center gap-3 text-xs">
                <label className="flex items-center gap-1.5 font-semibold text-navy">
                  <input
                    type="radio"
                    name="submitMode"
                    checked={submitImmediately}
                    onChange={() => setValue("submitImmediately", true)}
                  />
                  <span>Submit to operations</span>
                </label>
                <label className="flex items-center gap-1.5 font-semibold text-muted-foreground">
                  <input
                    type="radio"
                    name="submitMode"
                    checked={!submitImmediately}
                    onChange={() => setValue("submitImmediately", false)}
                  />
                  <span>Save as draft</span>
                </label>
              </div>
            ) : (
              <div />
            )}

            <Button
              type="submit"
              disabled={isSubmitting}
              className="min-h-11 gap-2 px-6 text-sm font-bold text-navy-deep"
            >
              <span>
                {isSubmitting
                  ? "Saving request..."
                  : submitImmediately
                    ? "Submit quote request"
                    : "Save quote draft"}
              </span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

const quoteDraftEditSchema = z
  .object({
    origin: z.string().trim().min(2, "Enter an origin city or port.").max(120),
    destination: z.string().trim().min(2, "Enter a destination city or port.").max(120),
    service: z.enum(SERVICE_MODES),
    preferredDate: z.string().trim().max(40).optional(),
    cargo: cargoItemInputSchema,
  })
  .refine((data) => data.origin.trim().toLowerCase() !== data.destination.trim().toLowerCase(), {
    message: "Choose a destination different from your origin.",
    path: ["destination"],
  })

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

  const draftForm = useForm<
    z.input<typeof quoteDraftEditSchema>,
    unknown,
    z.output<typeof quoteDraftEditSchema>
  >({
    resolver: zodResolver(quoteDraftEditSchema),
    defaultValues: {
      origin: initialQuote.origin,
      destination: initialQuote.destination,
      service: (SERVICE_MODES as readonly string[]).includes(initialQuote.service)
        ? (initialQuote.service as ServiceMode)
        : "Ocean freight",
      preferredDate: initialQuote.preferredDate ? formatDate(initialQuote.preferredDate) : "",
      cargo: {
        goodsDescription: initialCargo?.goodsDescription ?? "",
        packageCount: initialCargo?.packageCount ?? 1,
        grossWeightKg: initialCargo?.grossWeightKg ?? 100,
        lengthCm: initialCargo?.lengthCm ?? 60,
        widthCm: initialCargo?.widthCm ?? 40,
        heightCm: initialCargo?.heightCm ?? 40,
      },
    },
  })

  const submitDraftKeyRef = useRef<string | null>(null)
  const acceptKeysRef = useRef<Record<string, string>>({})

  const cargo = quote.cargoItems[0]

  async function saveOrSubmitDraft(values: z.output<typeof quoteDraftEditSchema>, submit: boolean) {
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
          origin: values.origin.trim(),
          destination: values.destination.trim(),
          service: values.service,
          preferredDate: values.preferredDate?.trim() || null,
          submit,
          ...(cargo ? { cargo: values.cargo } : {}),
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
    <div className="flex flex-col gap-6">
      {/* Route & reference header card (WORKSPACE-DESIGN.md) */}
      <Card>
        <CardContent className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
                  {quote.reference}
                </span>
                <Badge
                  variant="outline"
                  className={`text-[11px] font-bold capitalize ${statusBadgeClass(quote.status)}`}
                >
                  {quote.status.replace("_", " ")}
                </Badge>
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
        </CardContent>
      </Card>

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
        <div className="flex flex-col gap-6">
          {quote.booking ? (
            <Card
              className={
                quote.booking.status === "confirmed"
                  ? "border-emerald-300 bg-emerald-50"
                  : quote.booking.status === "rejected" || quote.booking.status === "cancelled"
                    ? "border-red-300 bg-red-50"
                    : "border-amber-300 bg-amber-50"
              }
            >
              <CardContent className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold tracking-wider text-navy uppercase">
                      Booking record
                    </p>
                    <h3 className="mt-1 text-lg font-bold text-navy">{quote.booking.reference}</h3>
                  </div>
                  <Badge
                    variant="outline"
                    className={`px-3 py-1 text-xs font-bold ${statusBadgeClass(quote.booking.status)}`}
                  >
                    {formatBookingStatusLabel(quote.booking.status)}
                  </Badge>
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
              </CardContent>
            </Card>
          ) : null}

          {quote.status === "draft" && canEditCustomerDraft ? (
            <Card>
              <CardContent className="flex flex-col gap-4 p-6">
                <h3 className="text-base font-bold text-navy">Edit draft before submission</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormTextField
                    id="draft-origin"
                    control={draftForm.control}
                    name="origin"
                    label="Origin"
                    labelClassName="text-xs font-bold text-navy"
                  />
                  <FormTextField
                    id="draft-destination"
                    control={draftForm.control}
                    name="destination"
                    label="Destination"
                    labelClassName="text-xs font-bold text-navy"
                  />
                  <FormSelectField
                    id="draft-service"
                    control={draftForm.control}
                    name="service"
                    label="Freight service"
                    labelClassName="text-xs font-bold text-navy"
                    options={SERVICE_MODES.map((mode) => ({ value: mode, label: mode }))}
                  />
                  <FormTextField
                    id="draft-date"
                    control={draftForm.control}
                    name="preferredDate"
                    type="date"
                    label="Target ready date"
                    labelClassName="text-xs font-bold text-navy"
                  />
                </div>
                <FormTextField
                  id="draft-goods"
                  control={draftForm.control}
                  name="cargo.goodsDescription"
                  label="Goods description"
                  labelClassName="text-xs font-bold text-navy"
                />
                <div className="grid gap-3 sm:grid-cols-5">
                  <FormTextField
                    id="draft-packages"
                    control={draftForm.control}
                    name="cargo.packageCount"
                    type="number"
                    min={1}
                    label="Packages"
                    labelClassName="text-xs font-bold text-navy"
                  />
                  <FormTextField
                    id="draft-weight"
                    control={draftForm.control}
                    name="cargo.grossWeightKg"
                    type="number"
                    min={0.1}
                    step="0.1"
                    label="Weight (kg)"
                    labelClassName="text-xs font-bold text-navy"
                  />
                  <FormTextField
                    id="draft-length"
                    control={draftForm.control}
                    name="cargo.lengthCm"
                    type="number"
                    min={1}
                    step="0.1"
                    label="Length (cm)"
                    labelClassName="text-xs font-bold text-navy"
                  />
                  <FormTextField
                    id="draft-width"
                    control={draftForm.control}
                    name="cargo.widthCm"
                    type="number"
                    min={1}
                    step="0.1"
                    label="Width (cm)"
                    labelClassName="text-xs font-bold text-navy"
                  />
                  <FormTextField
                    id="draft-height"
                    control={draftForm.control}
                    name="cargo.heightCm"
                    type="number"
                    min={1}
                    step="0.1"
                    label="Height (cm)"
                    labelClassName="text-xs font-bold text-navy"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={submittingAction || draftForm.formState.isSubmitting}
                    onClick={(event) =>
                      void draftForm.handleSubmit((values) => saveOrSubmitDraft(values, false))(
                        event,
                      )
                    }
                    className="min-h-10 px-4 text-xs font-bold text-navy"
                  >
                    Save draft changes
                  </Button>
                  <Button
                    type="button"
                    disabled={submittingAction || draftForm.formState.isSubmitting}
                    onClick={(event) =>
                      void draftForm.handleSubmit((values) => saveOrSubmitDraft(values, true))(
                        event,
                      )
                    }
                    className="min-h-10 px-4 text-xs font-bold text-navy-deep"
                  >
                    Submit to operations
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <div className="flex flex-col gap-4">
            <h3 className="text-base font-bold text-navy">Quote offers & versions</h3>
            {quote.versions.length === 0 ? (
              <Card>
                <CardContent className="p-6 text-sm text-muted-foreground">
                  No commercial quote offer has been issued yet. Operations will notify your team
                  when pricing is ready.
                </CardContent>
              </Card>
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
                  <Card key={version.id}>
                    <CardContent className="flex flex-col gap-4 p-6">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-navy">
                            Offer v{version.versionNumber}
                          </span>
                          <Badge
                            variant="outline"
                            className={`text-[11px] font-bold capitalize ${statusBadgeClass(expired && version.status === "issued" ? "expired" : version.status)}`}
                          >
                            {expired && version.status === "issued" ? "expired" : version.status}
                          </Badge>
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
                        <div className="flex flex-col gap-1 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950">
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
                        <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs">
                          <p className="font-bold text-amber-950">
                            Independent finance approval required before operations can issue this
                            loss-making offer.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Input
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
                              className="min-h-9 flex-1 bg-white text-xs"
                            />
                            <Button
                              type="button"
                              variant="navy"
                              disabled={submittingAction}
                              onClick={() => void handleApproveLoss(version.id)}
                              className="min-h-9 px-3 text-xs font-bold"
                            >
                              Approve loss quote
                            </Button>
                          </div>
                        </div>
                      ) : null}

                      {acceptable ? (
                        <div className="flex flex-col gap-3 border-t border-border pt-3">
                          <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-navy">
                            <span className="font-bold">
                              Cargo loss-sharing policy before booking:{" "}
                            </span>
                            {lossPolicyTerms
                              ? `${lossPolicyTerms.companySharePercent}% company share on verified claims — ${lossPolicyTerms.termsSummary}`
                              : "Standard claim review terms apply; active policy percentage must be configured before claim payout approvals."}
                          </div>
                          <div className="flex justify-end">
                            <Button
                              type="button"
                              disabled={submittingAction}
                              onClick={() => handleAcceptOffer(version.id)}
                              className="min-h-11 gap-2 px-5 text-xs font-bold text-navy-deep"
                            >
                              <span>
                                {submittingAction ? "Creating booking request..." : "Accept quote"}
                              </span>
                              <ArrowRight className="size-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                )
              })
            )}
          </div>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-2 text-sm font-bold text-navy">
                <Package className="size-4 text-orange-text" aria-hidden="true" />
                <span>Cargo specification</span>
              </div>
              {cargo ? (
                <dl className="mt-4 flex flex-col gap-2.5 text-xs">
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
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-2 text-sm font-bold text-navy">
                <Route className="size-4 text-orange-text" aria-hidden="true" />
                <span>Planned route legs</span>
              </div>
              <div className="mt-3 flex flex-col gap-2">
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
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

const quotePricingLineSchema = z.object({
  label: z.string().trim().min(2, "Every charge line requires a descriptive label.").max(120),
  category: z.enum(QUOTE_CHARGE_CATEGORIES),
  sellingMajor: z.string(),
  costMajor: z.string(),
})

const quotePricingEditorSchema = z.object({
  currency: z.string().trim().length(3),
  validUntil: z.string().trim().min(8, "Select an offer expiry date."),
  customerNote: z.string().max(1000).optional(),
  internalNote: z.string().max(1000).optional(),
  lines: z.array(quotePricingLineSchema).min(1, "Add at least one charge line.").max(20),
})

function defaultValidUntilDate(): string {
  return new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

export function QuotePricingEditorView({
  configuredRate,
  quote,
  canEditPricing,
}: {
  readonly quote: QuoteRequestView
  readonly configuredRate: {
    versionId: string
    versionNumber: number
    code: string
    currency: string
    amountMinor: number
    estimatedCostMinor: number
  } | null
  readonly canEditPricing: boolean
}) {
  const router = useRouter()
  const existingDraft = quote.versions.find((v) => v.status === "draft") ?? null
  const seedVersion = existingDraft ?? (configuredRate ? null : quote.versions[0]) ?? null
  const [draftVersionId, setDraftVersionId] = useState<string | null>(existingDraft?.id ?? null)
  const [error, setError] = useState<string | null>(null)

  const defaultLines =
    seedVersion && seedVersion.chargeLines.length > 0
      ? seedVersion.chargeLines.map((line) => ({
          label: line.label,
          category: line.category,
          sellingMajor: (line.amountMinor / 100).toFixed(2),
          costMajor: ((line.estimatedCostMinor ?? 0) / 100).toFixed(2),
        }))
      : [
          {
            label: `${quote.service} base haul`,
            category: "freight" as QuoteChargeCategory,
            sellingMajor: configuredRate
              ? (configuredRate.amountMinor / 100).toFixed(2)
              : "1850.00",
            costMajor: configuredRate
              ? (configuredRate.estimatedCostMinor / 100).toFixed(2)
              : "1450.00",
          },
        ]

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof quotePricingEditorSchema>,
    unknown,
    z.output<typeof quotePricingEditorSchema>
  >({
    resolver: zodResolver(quotePricingEditorSchema),
    defaultValues: {
      currency: seedVersion?.currency ?? configuredRate?.currency ?? "USD",
      validUntil: seedVersion ? formatDate(seedVersion.validUntil) : defaultValidUntilDate(),
      customerNote: seedVersion?.customerNote ?? "",
      internalNote: seedVersion?.internalNote ?? "",
      lines: defaultLines,
    },
  })

  const { fields, append, remove } = useFieldArray({
    control,
    name: "lines",
  })

  const watchedCurrency = useWatch({ control, name: "currency" }) ?? "USD"
  const watchedLines = useWatch({ control, name: "lines" }) ?? defaultLines

  if (!canEditPricing) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Only authorized operations specialists can create or issue commercial quote offers.
        </CardContent>
      </Card>
    )
  }

  if (quote.status === "draft") {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          This quote request is still an unsubmitted customer draft and cannot receive pricing until
          the customer submits it.
        </CardContent>
      </Card>
    )
  }

  if (quote.status === "accepted" || quote.status === "cancelled" || quote.status === "expired") {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          This quote is {quote.status} and cannot receive new offer revisions.
        </CardContent>
      </Card>
    )
  }

  const parsedLines = watchedLines.map((line) => ({
    label: (line.label ?? "").trim(),
    category: line.category ?? "freight",
    amountMinor: parseMajorToMinor(line.sellingMajor ?? "0"),
    estimatedCostMinor: parseMajorToMinor(line.costMajor ?? "0"),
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

  async function saveOrIssue(
    values: z.output<typeof quotePricingEditorSchema>,
    shouldIssue: boolean,
  ) {
    setError(null)
    const submitLines = values.lines.map((line) => ({
      label: line.label.trim(),
      category: line.category,
      amountMinor: parseMajorToMinor(line.sellingMajor),
      estimatedCostMinor: parseMajorToMinor(line.costMajor),
    }))
    if (submitLines.some((line) => line.label.length < 2)) {
      setError("Every charge line requires a descriptive label.")
      return
    }
    try {
      const payload = {
        currency: values.currency,
        validUntil: `${values.validUntil}T23:59:59.000Z`,
        customerNote: values.customerNote?.trim() || null,
        internalNote: values.internalNote?.trim() || null,
        chargeLines: submitLines,
        rateRuleVersionId:
          !draftVersionId &&
          configuredRate &&
          values.currency === configuredRate.currency &&
          submitLines[0]?.category === "freight" &&
          submitLines[0].amountMinor === configuredRate.amountMinor &&
          submitLines[0].estimatedCostMinor === configuredRate.estimatedCostMinor
            ? configuredRate.versionId
            : undefined,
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
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold tracking-wider text-orange-text uppercase">
                {quote.reference}
              </p>
              <h2 className="mt-1 text-xl font-bold text-navy">
                {quote.origin} → {quote.destination}
              </h2>
              <p className="text-xs text-muted-foreground">
                {quote.service}{" "}
                {configuredRate && !draftVersionId && (
                  <span>
                    {" "}
                    - Suggested freight from {configuredRate.code} v{configuredRate.versionNumber}{" "}
                    using gross weight
                  </span>
                )}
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

      <Card>
        <CardContent className="flex flex-col gap-6 p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormSelectField
              id="editor-currency"
              control={control}
              name="currency"
              label="Offer currency"
              labelClassName="text-xs font-bold text-navy"
              options={[
                { value: "USD", label: "USD" },
                { value: "GBP", label: "GBP" },
                { value: "EUR", label: "EUR" },
              ]}
            />
            <FormTextField
              id="editor-valid-until"
              control={control}
              name="validUntil"
              type="date"
              label="Offer valid until"
              labelClassName="text-xs font-bold text-navy"
            />
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-navy">Charge lines & estimated carrier cost</h3>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  append({
                    label: "",
                    category: "additional",
                    sellingMajor: "0.00",
                    costMajor: "0.00",
                  })
                }
                className="min-h-9 gap-1.5 px-3 text-xs font-bold text-navy"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Add charge line</span>
              </Button>
            </div>

            <div className="flex flex-col gap-3">
              {fields.map((field, index) => (
                <div
                  key={field.id}
                  className="grid items-end gap-3 rounded-lg border border-border p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"
                >
                  <FormTextField
                    id={`line-label-${index}`}
                    control={control}
                    name={`lines.${index}.label`}
                    label="Description"
                    labelClassName="text-[11px] font-bold text-navy"
                    className="min-h-10 text-xs"
                  />
                  <FormSelectField
                    id={`line-category-${index}`}
                    control={control}
                    name={`lines.${index}.category`}
                    label="Category"
                    labelClassName="text-[11px] font-bold text-navy"
                    className="min-h-10 text-xs"
                    options={QUOTE_CHARGE_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
                  />
                  <FormTextField
                    id={`line-selling-${index}`}
                    control={control}
                    name={`lines.${index}.sellingMajor`}
                    type="number"
                    min={0}
                    step="0.01"
                    valueAsNumber={false}
                    label={`Selling (${watchedCurrency})`}
                    labelClassName="text-[11px] font-bold text-navy"
                    className="min-h-10 text-xs"
                  />
                  <FormTextField
                    id={`line-cost-${index}`}
                    control={control}
                    name={`lines.${index}.costMajor`}
                    type="number"
                    min={0}
                    step="0.01"
                    valueAsNumber={false}
                    label="Est. carrier cost"
                    labelClassName="text-[11px] font-bold text-navy"
                    className="min-h-10 text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Remove charge line"
                    disabled={fields.length <= 1}
                    onClick={() => remove(index)}
                    className="min-h-10 px-2.5 text-muted-foreground hover:text-red-700"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 rounded-lg border border-border bg-surface p-4 text-xs sm:grid-cols-3">
            <div>
              <span className="text-muted-foreground">Customer selling total</span>
              <p className="mt-1 text-base font-bold text-navy">
                {formatMoney(watchedCurrency, totalSellingMinor)}
              </p>
            </div>
            <div>
              <span className="text-muted-foreground">Estimated carrier cost (internal)</span>
              <p className="mt-1 text-base font-bold text-navy">
                {formatMoney(watchedCurrency, totalCostMinor)}
              </p>
            </div>
            <div>
              <span className="text-muted-foreground">Estimated gross margin</span>
              <p className="mt-1 text-base font-bold text-navy">
                {formatMoney(watchedCurrency, totalSellingMinor - totalCostMinor)}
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
            <FormTextareaField
              id="editor-customer-note"
              control={control}
              name="customerNote"
              rows={3}
              label="Customer note (visible to customer)"
              labelClassName="text-xs font-bold text-navy"
              placeholder="Port cutoff terms, transit window, customs exclusions..."
              className="text-xs"
            />
            <FormTextareaField
              id="editor-internal-note"
              control={control}
              name="internalNote"
              rows={3}
              label="Internal staff note (hidden from customers)"
              labelClassName="text-xs font-bold text-navy"
              placeholder="Carrier rate ref, target net margin notes..."
              className="text-xs"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-3 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={handleSubmit((values) => saveOrIssue(values, false))}
              className="min-h-11 px-5 text-xs font-bold text-navy"
            >
              Save draft version
            </Button>
            <Button
              type="button"
              disabled={isSubmitting || !hasIndependentLossApproval}
              onClick={handleSubmit((values) => saveOrIssue(values, true))}
              className="min-h-11 gap-2 px-6 text-xs font-bold text-navy-deep"
            >
              <span>{isSubmitting ? "Issuing quote..." : "Issue quote to customer"}</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
