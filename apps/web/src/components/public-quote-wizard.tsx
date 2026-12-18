"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { ArrowLeft, ArrowRight, CheckCircle2, Package, Route, ShieldCheck } from "lucide-react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useState } from "react"
import { useForm } from "react-hook-form"
import type { z } from "zod"

import { Button } from "@/components/ui/button"
import { FormSelectField, FormTextField } from "@/components/ui/form-field"
import { SERVICE_MODES } from "@/contracts/common"
import { publicQuoteRequestSchema } from "@/contracts/quotes"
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

const SERVICE_OPTIONS = SERVICE_MODES.map((mode) => ({ value: mode, label: mode }))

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
  const [error, setError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState<{
    readonly response: PublicQuoteResponse
    readonly values: z.output<typeof publicQuoteRequestSchema>
  } | null>(null)

  const form = useForm<
    z.input<typeof publicQuoteRequestSchema>,
    unknown,
    z.output<typeof publicQuoteRequestSchema>
  >({
    resolver: zodResolver(publicQuoteRequestSchema),
    defaultValues: {
      origin: "",
      destination: "",
      service: initialService,
      preferredDate: "",
      cargo: {
        goodsDescription: "",
        packageCount: 10,
        grossWeightKg: 1200,
        lengthCm: 120,
        widthCm: 100,
        heightCm: 110,
      },
      guestName: "",
      guestEmail: "",
      guestCompanyName: "",
    },
  })

  async function handleNext(targetStep: 2 | 3) {
    setError(null)
    if (step === 1) {
      const ok = await form.trigger(["origin", "destination", "service", "preferredDate"])
      if (!ok) {
        const errors = form.formState.errors
        setError(
          errors.destination?.message ??
            errors.origin?.message ??
            "Enter your origin and destination before continuing.",
        )
        return
      }
    }
    if (step === 2) {
      const ok = await form.trigger([
        "cargo.goodsDescription",
        "cargo.packageCount",
        "cargo.grossWeightKg",
        "cargo.lengthCm",
        "cargo.widthCm",
        "cargo.heightCm",
      ])
      if (!ok) {
        const cErr = form.formState.errors.cargo
        setError(
          cErr?.goodsDescription?.message ??
            cErr?.packageCount?.message ??
            cErr?.grossWeightKg?.message ??
            cErr?.lengthCm?.message ??
            cErr?.widthCm?.message ??
            cErr?.heightCm?.message ??
            "Enter valid cargo dimensions and weight.",
        )
        return
      }
    }
    setStep(targetStep)
  }

  async function handleSubmit(values: z.output<typeof publicQuoteRequestSchema>) {
    setError(null)
    try {
      const data = await webApiFetch<PublicQuoteResponse>("/public/quote-requests", {
        method: "POST",
        body: JSON.stringify({
          ...values,
          preferredDate: values.preferredDate?.trim() || null,
        }),
      })

      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          GUEST_QUOTE_CLAIM_STORAGE_KEY,
          JSON.stringify({
            ...data,
            origin: values.origin,
            destination: values.destination,
            service: values.service,
            guestEmail: values.guestEmail,
          }),
        )
      }
      setSubmitted({ response: data, values })
    } catch (caught) {
      setError(
        caught instanceof WebApiError
          ? caught.message
          : "Unable to submit quote request right now.",
      )
    }
  }

  if (submitted) {
    const { response, values } = submitted
    const claimNext = `/client/quotes?claim=${encodeURIComponent(response.claimToken)}`
    return (
      <div className="flex flex-col gap-6 rounded-xl border border-border bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-700" aria-hidden="true" />
          <div>
            <p className="text-xs font-bold tracking-wider text-orange-text uppercase">
              Quote request received
            </p>
            <h2 className="mt-1 text-2xl font-bold text-navy">{response.reference}</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Your lane ({values.origin} → {values.destination}, {values.service}) is saved for{" "}
              <strong className="text-ink">{values.guestCompanyName}</strong>.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 text-sm">
          <div className="flex items-center gap-2 font-semibold text-navy">
            <ShieldCheck className="size-4 text-emerald-700" aria-hidden="true" />
            <span>Claim this quote into your ShipSwift workspace</span>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Create an account or sign in using <strong>{values.guestEmail}</strong> and verify your
            email address to attach <strong>{response.reference}</strong> to your business
            workspace.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href={`/signup?email=${encodeURIComponent(values.guestEmail)}&next=${encodeURIComponent(claimNext)}`}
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

  const summary = form.watch()

  return (
    <form
      onSubmit={form.handleSubmit(handleSubmit)}
      className="flex flex-col gap-6 rounded-xl border border-border bg-white p-6 shadow-sm sm:p-8"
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
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-sm font-bold text-navy">
            <Route className="size-4 text-orange-text" aria-hidden="true" />
            <span>Shipping lane & mode</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormTextField
              control={form.control}
              name="origin"
              id="quote-origin"
              label="Origin city or port"
              placeholder="e.g. Felixstowe, UK"
              className="min-h-11"
            />
            <FormTextField
              control={form.control}
              name="destination"
              id="quote-destination"
              label="Destination city or port"
              placeholder="e.g. Rotterdam, NL"
              className="min-h-11"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormSelectField
              control={form.control}
              name="service"
              id="quote-service"
              label="Freight service"
              options={SERVICE_OPTIONS}
            />
            <FormTextField
              control={form.control}
              name="preferredDate"
              id="quote-preferred-date"
              type="date"
              label="Target ready date (optional)"
              className="min-h-11"
            />
          </div>

          <div className="flex justify-end pt-2">
            <Button
              type="button"
              onClick={() => void handleNext(2)}
              className="min-h-11 rounded-md px-6 text-sm font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Continue to cargo</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-sm font-bold text-navy">
            <Package className="size-4 text-orange-text" aria-hidden="true" />
            <span>Cargo dimensions & weight</span>
          </div>

          <FormTextField
            control={form.control}
            name="cargo.goodsDescription"
            id="quote-goods"
            label="Goods description"
            placeholder="e.g. Palletized retail electronics"
            className="min-h-11"
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <FormTextField
              control={form.control}
              name="cargo.packageCount"
              id="quote-packages"
              type="number"
              min={1}
              step={1}
              label="Package count"
              className="min-h-11"
            />
            <FormTextField
              control={form.control}
              name="cargo.grossWeightKg"
              id="quote-weight"
              type="number"
              min={0.1}
              step="any"
              label="Gross weight (kg)"
              className="min-h-11"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <FormTextField
              control={form.control}
              name="cargo.lengthCm"
              id="quote-length"
              type="number"
              min={1}
              step="any"
              label="Length (cm)"
              className="min-h-11"
            />
            <FormTextField
              control={form.control}
              name="cargo.widthCm"
              id="quote-width"
              type="number"
              min={1}
              step="any"
              label="Width (cm)"
              className="min-h-11"
            />
            <FormTextField
              control={form.control}
              name="cargo.heightCm"
              id="quote-height"
              type="number"
              min={1}
              step="any"
              label="Height (cm)"
              className="min-h-11"
            />
          </div>

          <div className="flex flex-wrap justify-between gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setError(null)
                setStep(1)
              }}
              className="min-h-11 rounded-md px-4 text-sm font-semibold text-navy"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Back</span>
            </Button>
            <Button
              type="button"
              onClick={() => void handleNext(3)}
              className="min-h-11 rounded-md px-6 text-sm font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Review & contact details</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="flex flex-col gap-4">
          <div className="rounded-lg border border-border bg-surface p-4 text-xs">
            <div className="font-bold text-navy">Shipment summary</div>
            <p className="mt-1 text-muted-foreground">
              {summary.origin} → {summary.destination} · {summary.service}
              {summary.preferredDate ? ` · Target ${summary.preferredDate}` : ""}
            </p>
            <p className="mt-1 text-muted-foreground">
              {summary.cargo.goodsDescription} · {summary.cargo.packageCount} pkg ·{" "}
              {summary.cargo.grossWeightKg} kg ({summary.cargo.lengthCm} × {summary.cargo.widthCm} ×{" "}
              {summary.cargo.heightCm} cm)
            </p>
          </div>

          <FormTextField
            control={form.control}
            name="guestName"
            id="quote-guest-name"
            label="Full name"
            placeholder="Alex Mercer"
            className="min-h-11"
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <FormTextField
              control={form.control}
              name="guestEmail"
              id="quote-guest-email"
              type="email"
              label="Work email"
              placeholder="alex@company.com"
              className="min-h-11"
            />
            <FormTextField
              control={form.control}
              name="guestCompanyName"
              id="quote-guest-company"
              label="Company name"
              placeholder="Harbor Goods Ltd"
              className="min-h-11"
            />
          </div>

          <div className="flex flex-wrap justify-between gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setError(null)
                setStep(2)
              }}
              className="min-h-11 rounded-md px-4 text-sm font-semibold text-navy"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Back</span>
            </Button>
            <Button
              type="submit"
              disabled={form.formState.isSubmitting}
              className="min-h-11 rounded-md px-6 text-sm font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>
                {form.formState.isSubmitting ? "Submitting request..." : "Submit quote request"}
              </span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  )
}
