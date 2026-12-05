"use client"

import { ArrowLeft, ArrowRight, CheckCircle2, Package, Route, ShieldCheck } from "lucide-react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { type FormEvent, useState } from "react"

import { SERVICE_MODES } from "@/contracts/common"
import { WebApiError, webApiFetch } from "@/lib/client-api"

type ServiceMode = (typeof SERVICE_MODES)[number]

export const GUEST_QUOTE_CLAIM_STORAGE_KEY = "shipswift-guest-quote-claim"

interface PublicQuoteResponse {
  readonly quoteId: string
  readonly reference: string
  readonly status: string
  readonly claimToken: string
  readonly claimExpiresAt: string
}

function resolveInitialService(rawService: string | null): ServiceMode {
  if (!rawService) return "Ocean freight"
  const normalized = rawService.trim().toLowerCase()
  const matched = SERVICE_MODES.find((mode) => mode.toLowerCase() === normalized)
  return matched ?? "Ocean freight"
}

export function PublicQuoteWizard() {
  const searchParams = useSearchParams()
  const initialService = resolveInitialService(searchParams.get("service"))

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [origin, setOrigin] = useState("")
  const [destination, setDestination] = useState("")
  const [service, setService] = useState<ServiceMode>(initialService)
  const [preferredDate, setPreferredDate] = useState("")

  const [goodsDescription, setGoodsDescription] = useState("")
  const [packageCount, setPackageCount] = useState("10")
  const [grossWeightKg, setGrossWeightKg] = useState("1200")
  const [lengthCm, setLengthCm] = useState("120")
  const [widthCm, setWidthCm] = useState("100")
  const [heightCm, setHeightCm] = useState("110")

  const [guestName, setGuestName] = useState("")
  const [guestEmail, setGuestEmail] = useState("")
  const [guestCompanyName, setGuestCompanyName] = useState("")

  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState<PublicQuoteResponse | null>(null)

  function validateStep1(): string | null {
    if (origin.trim().length < 2) return "Enter an origin city or port."
    if (destination.trim().length < 2) return "Enter a destination city or port."
    if (origin.trim().toLowerCase() === destination.trim().toLowerCase()) {
      return "Choose a destination different from your origin."
    }
    return null
  }

  function validateStep2(): string | null {
    if (goodsDescription.trim().length < 2) return "Describe the cargo goods."
    const packages = Number(packageCount)
    const weight = Number(grossWeightKg)
    const length = Number(lengthCm)
    const width = Number(widthCm)
    const height = Number(heightCm)
    if (!Number.isInteger(packages) || packages < 1) return "Enter at least 1 package."
    if (!Number.isFinite(weight) || weight <= 0) return "Gross weight must be greater than 0 kg."
    if (!Number.isFinite(length) || length <= 0) return "Length must be greater than 0 cm."
    if (!Number.isFinite(width) || width <= 0) return "Width must be greater than 0 cm."
    if (!Number.isFinite(height) || height <= 0) return "Height must be greater than 0 cm."
    return null
  }

  function handleNext(targetStep: 2 | 3) {
    setError(null)
    if (step === 1) {
      const err = validateStep1()
      if (err) {
        setError(err)
        return
      }
    }
    if (step === 2) {
      const err = validateStep2()
      if (err) {
        setError(err)
        return
      }
    }
    setStep(targetStep)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    const step1Err = validateStep1()
    if (step1Err) {
      setError(step1Err)
      setStep(1)
      return
    }
    const step2Err = validateStep2()
    if (step2Err) {
      setError(step2Err)
      setStep(2)
      return
    }
    if (guestName.trim().length < 2) {
      setError("Enter your name.")
      return
    }
    if (!guestEmail.includes("@")) {
      setError("Enter a valid work email address.")
      return
    }
    if (guestCompanyName.trim().length < 2) {
      setError("Enter your company name.")
      return
    }

    setSubmitting(true)
    try {
      const data = await webApiFetch<PublicQuoteResponse>("/public/quote-requests", {
        method: "POST",
        body: JSON.stringify({
          guestName: guestName.trim(),
          guestEmail: guestEmail.trim(),
          guestCompanyName: guestCompanyName.trim(),
          origin: origin.trim(),
          destination: destination.trim(),
          service,
          preferredDate: preferredDate.trim() || null,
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

      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          GUEST_QUOTE_CLAIM_STORAGE_KEY,
          JSON.stringify({
            ...data,
            origin: origin.trim(),
            destination: destination.trim(),
            service,
            guestEmail: guestEmail.trim(),
          }),
        )
      }
      setSubmitted(data)
    } catch (caught) {
      setError(
        caught instanceof WebApiError
          ? caught.message
          : "Unable to submit quote request right now.",
      )
    } finally {
      setSubmitting(false)
    }
  }

  if (submitted) {
    const claimNext = `/client/quotes?claim=${encodeURIComponent(submitted.claimToken)}`
    return (
      <div className="space-y-6 rounded-xl border border-border bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-700" aria-hidden="true" />
          <div>
            <p className="text-xs font-bold tracking-wider text-orange-text uppercase">
              Quote request received
            </p>
            <h2 className="mt-1 text-2xl font-bold text-navy">{submitted.reference}</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Your lane ({origin.trim()} → {destination.trim()}, {service}) is saved for{" "}
              <strong className="text-ink">{guestCompanyName.trim()}</strong>.
            </p>
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-border bg-surface p-4 text-sm">
          <div className="flex items-center gap-2 font-semibold text-navy">
            <ShieldCheck className="size-4 text-emerald-700" aria-hidden="true" />
            <span>Claim this quote into your ShipSwift workspace</span>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Create an account or sign in using <strong>{guestEmail.trim()}</strong> and verify your
            email address to attach <strong>{submitted.reference}</strong> to your business
            workspace.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href={`/signup?email=${encodeURIComponent(guestEmail.trim())}&next=${encodeURIComponent(claimNext)}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-sm font-bold text-navy-deep transition-colors hover:bg-orange-hover"
          >
            <span>Create account & claim quote</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
          <Link
            href={`/login?next=${encodeURIComponent(claimNext)}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-navy px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#193b55]"
          >
            <span>Sign in & claim</span>
          </Link>
          <Link
            href={claimNext}
            className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-4 py-2.5 text-sm font-semibold text-navy transition-colors hover:bg-slate-50"
          >
            <span>Already signed in? Open workspace</span>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-6 rounded-xl border border-border bg-white p-6 shadow-sm sm:p-8"
      noValidate
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2 text-xs font-bold">
          {[
            { num: 1 as const, label: "1. Route & mode" },
            { num: 2 as const, label: "2. Cargo details" },
            { num: 3 as const, label: "3. Business contact" },
          ].map((item) => (
            <button
              key={item.num}
              type="button"
              aria-current={step === item.num ? "step" : undefined}
              onClick={() => {
                if (item.num < step) {
                  setError(null)
                  setStep(item.num)
                }
              }}
              className={`min-h-9 rounded-full px-3 py-1.5 transition-colors ${
                step === item.num
                  ? "bg-navy text-white"
                  : item.num < step
                    ? "bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                    : "bg-slate-100 text-slate-600"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="text-xs font-medium text-muted-foreground">Step {step} of 3</span>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {error}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-navy">
            <Route className="size-4 text-orange-text" aria-hidden="true" />
            <span>Shipping lane & mode</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="quote-origin" className="block text-xs font-bold text-ink">
                Origin city or port
              </label>
              <input
                id="quote-origin"
                type="text"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                placeholder="e.g. Felixstowe, UK"
                required
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="quote-destination" className="block text-xs font-bold text-ink">
                Destination city or port
              </label>
              <input
                id="quote-destination"
                type="text"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="e.g. Rotterdam, NL"
                required
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="quote-service" className="block text-xs font-bold text-ink">
                Freight service
              </label>
              <select
                id="quote-service"
                value={service}
                onChange={(e) => setService(e.target.value as ServiceMode)}
                className="min-h-11 w-full rounded-md border border-border bg-white px-3 py-2 text-sm focus:border-navy focus:outline-none"
              >
                {SERVICE_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="quote-preferred-date" className="block text-xs font-bold text-ink">
                Target ready date (optional)
              </label>
              <input
                id="quote-preferred-date"
                type="date"
                value={preferredDate}
                onChange={(e) => setPreferredDate(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={() => handleNext(2)}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-6 py-2.5 text-sm font-bold text-navy-deep transition-colors hover:bg-orange-hover"
            >
              <span>Continue to cargo</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-navy">
            <Package className="size-4 text-orange-text" aria-hidden="true" />
            <span>Cargo dimensions & weight</span>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="quote-goods" className="block text-xs font-bold text-ink">
              Goods description
            </label>
            <input
              id="quote-goods"
              type="text"
              value={goodsDescription}
              onChange={(e) => setGoodsDescription(e.target.value)}
              placeholder="e.g. Palletized retail electronics"
              required
              className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="quote-packages" className="block text-xs font-bold text-ink">
                Package count
              </label>
              <input
                id="quote-packages"
                type="number"
                min={1}
                step={1}
                value={packageCount}
                onChange={(e) => setPackageCount(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="quote-weight" className="block text-xs font-bold text-ink">
                Gross weight (kg)
              </label>
              <input
                id="quote-weight"
                type="number"
                min={0.1}
                step="any"
                value={grossWeightKg}
                onChange={(e) => setGrossWeightKg(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="quote-length" className="block text-xs font-bold text-ink">
                Length (cm)
              </label>
              <input
                id="quote-length"
                type="number"
                min={1}
                step="any"
                value={lengthCm}
                onChange={(e) => setLengthCm(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="quote-width" className="block text-xs font-bold text-ink">
                Width (cm)
              </label>
              <input
                id="quote-width"
                type="number"
                min={1}
                step="any"
                value={widthCm}
                onChange={(e) => setWidthCm(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="quote-height" className="block text-xs font-bold text-ink">
                Height (cm)
              </label>
              <input
                id="quote-height"
                type="number"
                min={1}
                step="any"
                value={heightCm}
                onChange={(e) => setHeightCm(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setError(null)
                setStep(1)
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-4 py-2.5 text-sm font-semibold text-navy hover:bg-slate-50"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={() => handleNext(3)}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-6 py-2.5 text-sm font-bold text-navy-deep transition-colors hover:bg-orange-hover"
            >
              <span>Review & contact details</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-surface p-4 text-xs">
            <div className="font-bold text-navy">Shipment summary</div>
            <p className="mt-1 text-muted-foreground">
              {origin.trim()} → {destination.trim()} · {service}
              {preferredDate ? ` · Target ${preferredDate}` : ""}
            </p>
            <p className="mt-1 text-muted-foreground">
              {goodsDescription.trim()} · {packageCount} pkg · {grossWeightKg} kg ({lengthCm} ×{" "}
              {widthCm} × {heightCm} cm)
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="quote-guest-name" className="block text-xs font-bold text-ink">
              Full name
            </label>
            <input
              id="quote-guest-name"
              type="text"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Alex Mercer"
              required
              className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="quote-guest-email" className="block text-xs font-bold text-ink">
                Work email
              </label>
              <input
                id="quote-guest-email"
                type="email"
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
                placeholder="alex@company.com"
                required
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="quote-guest-company" className="block text-xs font-bold text-ink">
                Company name
              </label>
              <input
                id="quote-guest-company"
                type="text"
                value={guestCompanyName}
                onChange={(e) => setGuestCompanyName(e.target.value)}
                placeholder="Harbor Goods Ltd"
                required
                className="min-h-11 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-navy focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setError(null)
                setStep(2)
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-4 py-2.5 text-sm font-semibold text-navy hover:bg-slate-50"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Back</span>
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-6 py-2.5 text-sm font-bold text-navy-deep transition-colors hover:bg-orange-hover disabled:opacity-60"
            >
              <span>{submitting ? "Submitting request..." : "Submit quote request"}</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </form>
  )
}
