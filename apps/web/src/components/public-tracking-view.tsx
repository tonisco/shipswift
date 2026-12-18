"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { AlertTriangle, ArrowRight, CheckCircle2, MapPin, Package, Search } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { useForm } from "react-hook-form"
import type { z } from "zod"

import { Button } from "@/components/ui/button"
import { FormTextField } from "@/components/ui/form-field"
import { publicTrackingLookupSchema } from "@/contracts/fulfilment"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type { PublicTrackingView } from "@/server/modules/fulfilment/domain/fulfilment"

type TrackingLookupValues = z.infer<typeof publicTrackingLookupSchema>

function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "Pending"
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return "Pending"
  return date.toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  })
}

export function PublicTrackingLookup({
  initialReference = "",
}: {
  readonly initialReference?: string
}) {
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<PublicTrackingView | null>(null)

  const form = useForm<TrackingLookupValues>({
    resolver: zodResolver(publicTrackingLookupSchema),
    defaultValues: { reference: initialReference },
  })

  async function handleSubmit(values: TrackingLookupValues) {
    setError(null)
    try {
      const tracking = await webApiFetch<PublicTrackingView>("/public/tracking/lookup", {
        method: "POST",
        body: JSON.stringify({ reference: values.reference }),
      })
      setResult(tracking)
    } catch (caught) {
      setResult(null)
      setError(
        caught instanceof WebApiError
          ? caught.message
          : "Unable to look up that shipment reference right now.",
      )
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <form
        onSubmit={form.handleSubmit(handleSubmit)}
        className="flex flex-col gap-3 rounded-xl border border-border bg-white p-6 shadow-sm sm:flex-row sm:items-end"
        noValidate
      >
        <FormTextField
          control={form.control}
          name="reference"
          id="tracking-reference-input"
          label="Shipment tracking reference"
          placeholder="SS-A1B2C3D4E5"
          autoComplete="off"
          containerClassName="flex-1"
          className="min-h-11 font-medium uppercase"
        />
        <Button
          type="submit"
          disabled={form.formState.isSubmitting}
          className="min-h-11 rounded-md px-6 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <Search className="size-4" aria-hidden="true" />
          <span>{form.formState.isSubmitting ? "Checking status..." : "Track shipment"}</span>
        </Button>
      </form>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-bold">Tracking lookup unavailable</p>
            <p className="mt-0.5 text-xs">{error}</p>
          </div>
        </div>
      ) : null}

      {result ? (
        <div className="space-y-6 rounded-xl border border-border bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
            <div>
              <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
                {result.reference}
              </span>
              <h2 className="mt-1 text-2xl font-bold text-navy">
                {result.origin} → {result.destination}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {result.service}
                {result.estimatedArrivalAt
                  ? ` · Est. arrival ${formatDateTime(result.estimatedArrivalAt)}`
                  : ""}
              </p>
            </div>
            <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold text-sky-900 capitalize">
              {result.status.replaceAll("_", " ")}
            </span>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-navy">Approved public milestones</h3>
            {result.milestones.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Shipment booked; first carrier milestone is pending.
              </p>
            ) : (
              <ol className="space-y-3">
                {result.milestones.map((milestone, idx) => (
                  <li
                    key={`${milestone.title}-${idx}`}
                    className="flex items-start justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3 text-xs"
                  >
                    <div className="flex items-start gap-3">
                      <CheckCircle2
                        className="mt-0.5 size-4 shrink-0 text-emerald-700"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="font-bold text-navy">{milestone.title}</p>
                        {milestone.location ? (
                          <p className="mt-0.5 flex items-center gap-1 text-muted-foreground">
                            <MapPin className="size-3" aria-hidden="true" />
                            <span>{milestone.location}</span>
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <span className="shrink-0 font-medium text-muted-foreground">
                      {formatDateTime(milestone.occurredAt)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4 text-xs text-muted-foreground">
            <span>
              Public view excludes shipper/recipient contacts, pricing, and internal operational
              notes.
            </span>
            <Link
              href="/login"
              className="inline-flex items-center gap-1 font-bold text-navy hover:underline"
            >
              <span>Sign in for full workspace access</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : !error ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center">
          <Package className="mx-auto size-8 text-navy" aria-hidden="true" />
          <h2 className="mt-3 text-base font-bold text-navy">Your next update starts here</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Enter your unguessable ShipSwift shipment reference above to view current milestone
            progress.
          </p>
        </div>
      ) : null}
    </div>
  )
}
