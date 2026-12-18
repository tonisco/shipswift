"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { ArrowRight, CheckCircle2, Trash2 } from "lucide-react"
import { useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { useForm } from "react-hook-form"
import type { z } from "zod"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FormSelectField, FormTextareaField, FormTextField } from "@/components/ui/form-field"
import { INQUIRY_TOPICS, publicInquirySchema } from "@/contracts/communications"
import { publicDeletionRequestSchema } from "@/contracts/identity"
import { WebApiError, webApiFetch } from "@/lib/client-api"

type InquiryFormValues = z.infer<typeof publicInquirySchema>
type DeletionFormValues = z.infer<typeof publicDeletionRequestSchema>

const FREQUENCY_OPTIONS = [
  { value: "My first shipment", label: "My first shipment" },
  { value: "A few times a year", label: "A few times a year" },
  { value: "Monthly", label: "Monthly" },
  { value: "Weekly", label: "Weekly" },
] as const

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
        <Button
          type="button"
          variant="navy"
          size="lg"
          onClick={() => setSubmitted(null)}
          className="mt-4 text-xs font-bold"
        >
          Send another inquiry
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormTextField
          control={form.control}
          name="name"
          label="Your name"
          autoComplete="name"
          placeholder="Full name"
          className="py-2.5"
        />
        <FormTextField
          control={form.control}
          name="email"
          type="email"
          label="Work email"
          autoComplete="email"
          placeholder="you@company.com"
          className="py-2.5"
        />
      </div>

      <FormTextField
        control={form.control}
        name="companyName"
        label="Company"
        autoComplete="organization"
        placeholder="Your business name"
        className="py-2.5"
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <FormSelectField
          control={form.control}
          name="topic"
          label="What can we help with?"
          options={INQUIRY_TOPICS.map((topic) => ({ value: topic, label: topic }))}
        />
        <FormSelectField
          control={form.control}
          name="frequency"
          label="Shipping frequency"
          options={FREQUENCY_OPTIONS}
        />
      </div>

      <FormTextareaField
        control={form.control}
        name="message"
        label="Your message"
        rows={5}
        placeholder="Tell us about your route, cargo, or question."
      />

      {serverError ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
        >
          {serverError}
        </p>
      ) : null}

      <Button
        type="submit"
        disabled={form.formState.isSubmitting}
        className="min-h-12 w-fit rounded-md px-6 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
      >
        <span>{form.formState.isSubmitting ? "Sending inquiry..." : "Send inquiry"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </Button>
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
    <Card id="account-deletion" className="bg-surface">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm font-bold text-navy">
          <Trash2 className="size-4 text-orange-text" aria-hidden="true" />
          <span>Web Account Deletion Request</span>
        </CardTitle>
        <CardDescription className="text-xs leading-relaxed">
          Signed-in users can complete immediate verified deletion in Workspace Security Settings.
          If you no longer have session access or prefer to initiate a privacy removal request from
          the web, submit the account email below.
        </CardDescription>
      </CardHeader>

      <CardContent>
        {result ? (
          <div role="status" className="rounded-lg border border-border bg-white p-4 text-xs">
            <div className="font-bold text-navy">Request recorded ({result.id})</div>
            <p className="mt-1 text-muted-foreground">{result.retainedSummary}</p>
          </div>
        ) : (
          <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-3" noValidate>
            <FormTextField
              control={form.control}
              name="email"
              type="email"
              label="Account email"
              placeholder="account@company.com"
            />
            <FormTextField
              control={form.control}
              name="reason"
              label="Notes (optional)"
              placeholder="Optional context or sole-administrator transfer note"
            />
            {error ? (
              <p role="alert" className="text-xs font-semibold text-destructive">
                {error}
              </p>
            ) : null}
            <Button
              type="submit"
              variant="navy"
              disabled={form.formState.isSubmitting}
              className="min-h-10 w-fit px-4 text-xs font-bold"
            >
              {form.formState.isSubmitting ? "Recording request..." : "Request account deletion"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  )
}
