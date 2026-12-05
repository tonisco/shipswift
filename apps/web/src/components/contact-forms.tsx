"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { ArrowRight, CheckCircle2, Trash2 } from "lucide-react"
import { useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { useForm } from "react-hook-form"
import type { z } from "zod"

import { INQUIRY_TOPICS, publicInquirySchema } from "@/contracts/communications"
import { publicDeletionRequestSchema } from "@/contracts/identity"
import { WebApiError, webApiFetch } from "@/lib/client-api"

type InquiryFormValues = z.infer<typeof publicInquirySchema>
type DeletionFormValues = z.infer<typeof publicDeletionRequestSchema>

export function PublicContactInquiryForm() {
  const searchParams = useSearchParams()
  const initialService = searchParams.get("service")
  const [submitted, setSubmitted] = useState<{
    readonly id: string
    readonly status: string
  } | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)

  const form = useForm<InquiryFormValues>({
    resolver: zodResolver(publicInquirySchema),
    defaultValues: {
      name: "",
      email: "",
      companyName: "",
      topic: "Planning a shipment",
      frequency: "A few times a year",
      message: "",
    },
  })

  useEffect(() => {
    if (initialService && (INQUIRY_TOPICS as readonly string[]).includes(initialService)) {
      form.setValue("topic", initialService)
    }
  }, [form, initialService])

  async function onSubmit(values: InquiryFormValues) {
    setServerError(null)
    try {
      const result = await webApiFetch<{ readonly id: string; readonly status: string }>(
        "/public/inquiries",
        {
          method: "POST",
          body: JSON.stringify(values),
        },
      )
      setSubmitted(result)
      form.reset()
    } catch (error) {
      setServerError(
        error instanceof WebApiError ? error.message : "Unable to send your inquiry right now.",
      )
    }
  }

  if (submitted) {
    return (
      <div
        role="status"
        className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-ink"
      >
        <div className="flex items-center gap-2.5 font-bold text-emerald-900">
          <CheckCircle2 className="size-5 text-emerald-700" aria-hidden="true" />
          <span>Inquiry received by ShipSwift operations</span>
        </div>
        <p className="mt-2 text-sm text-emerald-900">
          Reference ID: <code className="font-mono font-bold">{submitted.id}</code> (status:{" "}
          {submitted.status}). Our operations team will follow up at your work email.
        </p>
        <button
          type="button"
          onClick={() => setSubmitted(null)}
          className="mt-4 inline-flex min-h-10 items-center rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
        >
          Send another inquiry
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-xs font-bold text-ink">
          Your name
          <input
            type="text"
            autoComplete="name"
            placeholder="Full name"
            {...form.register("name")}
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
          />
          {form.formState.errors.name ? (
            <span className="mt-1 block text-xs font-medium text-destructive">
              {form.formState.errors.name.message}
            </span>
          ) : null}
        </label>

        <label className="block text-xs font-bold text-ink">
          Work email
          <input
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            {...form.register("email")}
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
          />
          {form.formState.errors.email ? (
            <span className="mt-1 block text-xs font-medium text-destructive">
              {form.formState.errors.email.message}
            </span>
          ) : null}
        </label>
      </div>

      <label className="block text-xs font-bold text-ink">
        Company
        <input
          type="text"
          autoComplete="organization"
          placeholder="Your business name"
          {...form.register("companyName")}
          className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
        />
        {form.formState.errors.companyName ? (
          <span className="mt-1 block text-xs font-medium text-destructive">
            {form.formState.errors.companyName.message}
          </span>
        ) : null}
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-xs font-bold text-ink">
          What can we help with?
          <select
            {...form.register("topic")}
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
          >
            {INQUIRY_TOPICS.map((topic) => (
              <option key={topic} value={topic}>
                {topic}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs font-bold text-ink">
          Shipping frequency
          <select
            {...form.register("frequency")}
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
          >
            <option value="My first shipment">My first shipment</option>
            <option value="A few times a year">A few times a year</option>
            <option value="Monthly">Monthly</option>
            <option value="Weekly">Weekly</option>
          </select>
        </label>
      </div>

      <label className="block text-xs font-bold text-ink">
        Your message
        <textarea
          rows={5}
          placeholder="Tell us about your route, cargo, or question."
          {...form.register("message")}
          className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
        />
        {form.formState.errors.message ? (
          <span className="mt-1 block text-xs font-medium text-destructive">
            {form.formState.errors.message.message}
          </span>
        ) : null}
      </label>

      {serverError ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
        >
          {serverError}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={form.formState.isSubmitting}
        className="inline-flex min-h-12 items-center gap-2 rounded-md bg-orange px-6 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
      >
        <span>{form.formState.isSubmitting ? "Sending inquiry..." : "Send inquiry"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </button>
    </form>
  )
}

export function PublicAccountDeletionForm() {
  const [result, setResult] = useState<{
    readonly id: string
    readonly status: string
    readonly retainedSummary: string
  } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const form = useForm<DeletionFormValues>({
    resolver: zodResolver(publicDeletionRequestSchema),
    defaultValues: {
      email: "",
      reason: "",
    },
  })

  async function onSubmit(values: DeletionFormValues) {
    setError(null)
    try {
      const response = await webApiFetch<{
        readonly id: string
        readonly status: string
        readonly retainedSummary: string
      }>("/public/deletion-requests", {
        method: "POST",
        body: JSON.stringify(values),
      })
      setResult(response)
      form.reset()
    } catch (err) {
      setError(
        err instanceof WebApiError ? err.message : "Unable to record account deletion request.",
      )
    }
  }

  return (
    <div id="account-deletion" className="rounded-xl border border-border bg-surface p-6">
      <div className="flex items-center gap-2 text-sm font-bold text-navy">
        <Trash2 className="size-4 text-orange-text" aria-hidden="true" />
        <span>Web Account Deletion Request</span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        Signed-in users can complete immediate verified deletion in Workspace Security Settings. If
        you no longer have session access or prefer to initiate a privacy removal request from the
        web, submit the account email below.
      </p>

      {result ? (
        <div role="status" className="mt-4 rounded-lg border border-border bg-white p-4 text-xs">
          <div className="font-bold text-navy">Request recorded ({result.id})</div>
          <p className="mt-1 text-muted-foreground">{result.retainedSummary}</p>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(onSubmit)} className="mt-4 space-y-3" noValidate>
          <label className="block text-xs font-bold text-ink">
            Account email
            <input
              type="email"
              placeholder="account@company.com"
              {...form.register("email")}
              className="mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
            {form.formState.errors.email ? (
              <span className="mt-1 block text-xs text-destructive">
                {form.formState.errors.email.message}
              </span>
            ) : null}
          </label>
          <label className="block text-xs font-bold text-ink">
            Notes (optional)
            <input
              type="text"
              placeholder="Optional context or sole-administrator transfer note"
              {...form.register("reason")}
              className="mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          {error ? (
            <p role="alert" className="text-xs font-semibold text-destructive">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={form.formState.isSubmitting}
            className="inline-flex min-h-10 items-center rounded-md bg-navy px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
          >
            {form.formState.isSubmitting ? "Recording request..." : "Request account deletion"}
          </button>
        </form>
      )}
    </div>
  )
}
