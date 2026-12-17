"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FormSelectField, FormTextareaField, FormTextField } from "@/components/ui/form-field"
import { Input } from "@/components/ui/input"
import { SERVICE_MODES } from "@/contracts/common"
import { webApiFetch } from "@/lib/client-api"

function formatMinor(minor: number, currency = "USD"): string {
  return `${currency} ${(minor / 100).toFixed(2)}`
}

export interface CarrierRowProp {
  readonly id: string
  readonly name: string
  readonly service: string
  readonly contactEmail: string | null
  readonly status: "active" | "paused"
  readonly createdAt: string
}

export interface RateRuleVersionProp {
  readonly id: string
  readonly versionNumber: number
  readonly status: string
  readonly currency: string
  readonly baseChargeMinor: number
  readonly perKgMinor: number
  readonly minChargeMinor: number
  readonly fuelSurchargeBps: number
  readonly estimatedMarginBps: number
  readonly effectiveFrom: string
  readonly effectiveTo: string | null
  readonly notes: string | null
}

export interface RateRuleProp {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly service: string
  readonly originZone: string
  readonly destinationZone: string
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly status: "draft" | "active" | "paused" | "archived"
  readonly activeVersionNumber: number | null
  readonly versions: readonly RateRuleVersionProp[]
}

export interface ServiceAreaProp {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly originCountry: string
  readonly originCity: string | null
  readonly destinationCountry: string
  readonly destinationCity: string | null
  readonly service: string
  readonly carrierId: string | null
  readonly carrierName: string | null
  readonly leadTimeMinDays: number
  readonly leadTimeMaxDays: number
  readonly status: "active" | "paused" | "archived"
  readonly notes: string | null
}

export interface NotificationTemplateVersionProp {
  readonly id: string
  readonly versionNumber: number
  readonly status: string
  readonly subjectTemplate: string
  readonly bodyTemplate: string
  readonly variables: readonly string[]
  readonly changeNote: string | null
  readonly publishedAt: string | null
}

export interface NotificationTemplateProp {
  readonly id: string
  readonly templateKey: string
  readonly name: string
  readonly channel: "in_app" | "email"
  readonly description: string | null
  readonly status: "active" | "paused" | "archived"
  readonly activeVersionNumber: number
  readonly versions: readonly NotificationTemplateVersionProp[]
}

export interface IntegrationConnectionProp {
  readonly id: string
  readonly providerKey: string
  readonly name: string
  readonly category: string
  readonly healthStatus: "healthy" | "degraded" | "unconfigured" | "paused"
  readonly configured: boolean
  readonly endpointSummary: string | null
  readonly lastCheckedAt: string | null
  readonly lastEventAt: string | null
  readonly lastErrorSummary: string | null
  readonly openFailureCount: number
}

interface IntegrationEventDto {
  readonly id: string
  readonly source: "outbox" | "webhook"
  readonly providerKey: string
  readonly eventType: string
  readonly aggregateType: string | null
  readonly aggregateId: string | null
  readonly status: string
  readonly attempts: number
  readonly failedAttempts: number
  readonly lastError: string | null
  readonly retryable: boolean
  readonly occurredAt: string
  readonly payloadSummary: Readonly<Record<string, unknown>>
}

interface PreviewResultDto {
  readonly rateRuleCode: string
  readonly rateRuleName: string
  readonly versionNumber: number
  readonly carrierName: string | null
  readonly currency: string
  readonly baseChargeMinor: number
  readonly weightChargeMinor: number
  readonly minChargeMinor: number
  readonly fuelSurchargeMinor: number
  readonly totalCustomerMinor: number
  readonly estimatedCarrierCostMinor: number
  readonly estimatedMarginMinor: number
}

const SERVICE_OPTIONS = SERVICE_MODES.map((mode) => ({ value: mode, label: mode }))

const carrierFormSchema = z.object({
  name: z.string().trim().min(2, "Enter carrier name."),
  service: z.enum(SERVICE_MODES),
  contactEmail: z
    .string()
    .trim()
    .refine((val) => val === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
      message: "Enter a valid dispatch email.",
    }),
})

const rateRuleFormSchema = z.object({
  code: z.string().trim().min(3, "Enter a rate rule code."),
  name: z.string().trim().min(3, "Enter a rate rule name."),
  service: z.enum(SERVICE_MODES),
  carrierId: z.string(),
  originZone: z.string().trim().min(2, "Enter an origin zone."),
  destinationZone: z.string().trim().min(2, "Enter a destination zone."),
  currency: z.string().trim().length(3, "Use 3-letter ISO currency."),
  baseChargeMinor: z.coerce.number().int().min(0),
  perKgMinor: z.coerce.number().int().min(0),
  minChargeMinor: z.coerce.number().int().min(0),
  fuelSurchargeBps: z.coerce.number().int().min(0).max(10_000),
  estimatedMarginBps: z.coerce.number().int().min(0).max(9_000),
})

const ratePreviewFormSchema = z.object({
  service: z.enum(SERVICE_MODES),
  chargeableWeightKg: z.coerce.number().positive("Weight must be greater than zero."),
  originZone: z.string().trim().min(2, "Enter an origin zone."),
  destinationZone: z.string().trim().min(2, "Enter a destination zone."),
})

const serviceAreaFormSchema = z
  .object({
    code: z.string().trim().min(3, "Enter a corridor code."),
    name: z.string().trim().min(3, "Enter a corridor name."),
    service: z.enum(SERVICE_MODES),
    originCountry: z.string().trim().min(2, "Enter an origin country."),
    originCity: z.string().trim(),
    carrierId: z.string(),
    destinationCountry: z.string().trim().min(2, "Enter a destination country."),
    destinationCity: z.string().trim(),
    leadTimeMinDays: z.coerce.number().int().min(1),
    leadTimeMaxDays: z.coerce.number().int().min(1),
  })
  .refine((d) => d.leadTimeMaxDays >= d.leadTimeMinDays, {
    message: "Max days must be >= min days.",
    path: ["leadTimeMaxDays"],
  })

const templatePublishSchema = z.object({
  subjectTemplate: z.string().trim().min(3, "Enter a subject template."),
  bodyTemplate: z.string().trim().min(5, "Enter a body template."),
  changeNote: z.string().trim(),
})

const templateTestFormSchema = z.object({
  recipientEmail: z.string().trim().email("Enter a valid verified staff email."),
})

export function AdminCarriersView({
  initialCarriers,
}: {
  readonly initialCarriers: readonly CarrierRowProp[]
}) {
  const router = useRouter()
  const [carriers, setCarriers] = useState(initialCarriers)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const form = useForm<z.infer<typeof carrierFormSchema>>({
    resolver: zodResolver(carrierFormSchema),
    defaultValues: {
      name: "",
      service: "Air freight",
      contactEmail: "",
    },
  })

  async function handleCreate(values: z.infer<typeof carrierFormSchema>) {
    setBusy(true)
    setFeedback(null)
    setError(null)
    try {
      const created = await webApiFetch<CarrierRowProp>("/carriers", {
        method: "POST",
        body: JSON.stringify({
          name: values.name,
          service: values.service,
          contactEmail: values.contactEmail.trim() || null,
        }),
      })
      setCarriers((prev) => [...prev, created])
      form.reset({ name: "", service: values.service, contactEmail: "" })
      setFeedback(`Added carrier ${created.name}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create carrier.")
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleStatus(carrier: CarrierRowProp) {
    setBusy(true)
    setFeedback(null)
    setError(null)
    const nextStatus = carrier.status === "active" ? "paused" : "active"
    try {
      const updated = await webApiFetch<CarrierRowProp>(`/carriers/${carrier.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      })
      setCarriers((prev) => prev.map((item) => (item.id === carrier.id ? updated : item)))
      setFeedback(`${updated.name} is now ${updated.status}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update carrier status.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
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

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-lg font-bold text-navy">
            Add carrier partner
          </CardTitle>
          <CardDescription>
            Active carriers are selectable for new bookings. Pausing a referenced carrier preserves
            past shipment history.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={form.handleSubmit(handleCreate)}
            className="grid gap-4 sm:grid-cols-4 sm:items-end"
            noValidate
          >
            <FormTextField
              control={form.control}
              name="name"
              label="Carrier name"
              labelClassName="uppercase"
              placeholder="Atlantic Air Cargo"
            />
            <FormSelectField
              control={form.control}
              name="service"
              label="Primary mode"
              labelClassName="uppercase"
              options={SERVICE_OPTIONS}
            />
            <FormTextField
              control={form.control}
              name="contactEmail"
              type="email"
              label="Dispatch email"
              labelClassName="uppercase"
              placeholder="dispatch@carrier.example"
            />
            <Button
              type="submit"
              variant="navy"
              disabled={busy || form.formState.isSubmitting}
              className="min-h-11 px-4 font-semibold"
            >
              Add carrier
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle as="h2" className="text-lg font-bold text-navy">
            Configured carriers
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface text-xs tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th className="px-6 py-3">Carrier</th>
                  <th className="px-6 py-3">Service</th>
                  <th className="px-6 py-3">Dispatch contact</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {carriers.map((carrier) => (
                  <tr key={carrier.id}>
                    <td className="px-6 py-3 font-semibold text-navy">{carrier.name}</td>
                    <td className="px-6 py-3 text-navy">{carrier.service}</td>
                    <td className="px-6 py-3 text-muted-foreground">
                      {carrier.contactEmail ?? "—"}
                    </td>
                    <td className="px-6 py-3">
                      <Badge
                        variant="secondary"
                        className={
                          carrier.status === "active"
                            ? "bg-emerald-100 text-emerald-900"
                            : "bg-slate-200 text-slate-800"
                        }
                      >
                        {carrier.status}
                      </Badge>
                    </td>
                    <td className="px-6 py-3 text-right">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleToggleStatus(carrier)}
                        className="font-semibold text-navy"
                      >
                        {carrier.status === "active" ? "Pause carrier" : "Activate carrier"}
                      </Button>
                    </td>
                  </tr>
                ))}
                {carriers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-8 text-center text-muted-foreground">
                      No carriers configured yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export function AdminRateRulesView({
  initialRules,
  carriers,
}: {
  readonly initialRules: readonly RateRuleProp[]
  readonly carriers: readonly CarrierRowProp[]
}) {
  const router = useRouter()
  const [rules, setRules] = useState(initialRules)
  const [previewResult, setPreviewResult] = useState<PreviewResultDto | null>(null)
  const [versionInputs, setVersionInputs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const createForm = useForm<
    z.input<typeof rateRuleFormSchema>,
    unknown,
    z.output<typeof rateRuleFormSchema>
  >({
    resolver: zodResolver(rateRuleFormSchema),
    defaultValues: {
      code: "",
      name: "",
      service: "Air freight",
      carrierId: "",
      originZone: "China",
      destinationZone: "Nigeria",
      currency: "USD",
      baseChargeMinor: 25000,
      perKgMinor: 650,
      minChargeMinor: 35000,
      fuelSurchargeBps: 800,
      estimatedMarginBps: 1500,
    },
  })

  const previewForm = useForm<
    z.input<typeof ratePreviewFormSchema>,
    unknown,
    z.output<typeof ratePreviewFormSchema>
  >({
    resolver: zodResolver(ratePreviewFormSchema),
    defaultValues: {
      service: "Air freight",
      chargeableWeightKg: 120,
      originZone: "China",
      destinationZone: "Nigeria",
    },
  })

  async function handleCreateRule(values: z.output<typeof rateRuleFormSchema>) {
    setBusy(true)
    setFeedback(null)
    setError(null)
    try {
      const created = await webApiFetch<RateRuleProp>("/rate-rules", {
        method: "POST",
        body: JSON.stringify({
          code: values.code,
          name: values.name,
          service: values.service,
          originZone: values.originZone,
          destinationZone: values.destinationZone,
          carrierId: values.carrierId || null,
          activateImmediately: true,
          version: {
            currency: values.currency.toUpperCase(),
            baseChargeMinor: values.baseChargeMinor,
            perKgMinor: values.perKgMinor,
            minChargeMinor: values.minChargeMinor,
            fuelSurchargeBps: values.fuelSurchargeBps,
            estimatedMarginBps: values.estimatedMarginBps,
            effectiveFrom: new Date().toISOString(),
            notes: null,
          },
        }),
      })
      setRules((prev) => [created, ...prev])
      createForm.reset({
        ...createForm.getValues(),
        code: "",
        name: "",
      })
      setFeedback(`Created rate rule ${created.code} (v${created.activeVersionNumber ?? 1}).`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create rate rule.")
    } finally {
      setBusy(false)
    }
  }

  async function handlePreview(values: z.output<typeof ratePreviewFormSchema>) {
    setBusy(true)
    setError(null)
    try {
      const preview = await webApiFetch<PreviewResultDto>("/rate-rules/preview", {
        method: "POST",
        body: JSON.stringify(values),
      })
      setPreviewResult(preview)
    } catch (err) {
      setPreviewResult(null)
      setError(err instanceof Error ? err.message : "No matching rate rule found.")
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleStatus(rule: RateRuleProp) {
    setBusy(true)
    setError(null)
    setFeedback(null)
    const nextStatus = rule.status === "active" ? "paused" : "active"
    try {
      const updated = await webApiFetch<RateRuleProp>(`/rate-rules/${rule.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      })
      setRules((prev) => prev.map((item) => (item.id === rule.id ? updated : item)))
      setFeedback(`${updated.code} status updated to ${updated.status}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update rate rule.")
    } finally {
      setBusy(false)
    }
  }

  async function handlePublishNewVersion(rule: RateRuleProp) {
    const active =
      rule.versions.find((v) => v.versionNumber === rule.activeVersionNumber) ?? rule.versions[0]
    if (!active) return
    const nextPerKg = Number(versionInputs[rule.id] ?? active.perKgMinor)
    setBusy(true)
    setError(null)
    setFeedback(null)
    try {
      const updated = await webApiFetch<RateRuleProp>(`/rate-rules/${rule.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          activateNewVersion: true,
          newVersion: {
            currency: active.currency,
            baseChargeMinor: active.baseChargeMinor,
            perKgMinor: nextPerKg,
            minChargeMinor: active.minChargeMinor,
            fuelSurchargeBps: active.fuelSurchargeBps,
            estimatedMarginBps: active.estimatedMarginBps,
            effectiveFrom: new Date().toISOString(),
            notes: `Published new per-kg rate (${nextPerKg} minor units/kg)`,
          },
        }),
      })
      setRules((prev) => prev.map((item) => (item.id === rule.id ? updated : item)))
      setFeedback(
        `Published v${updated.activeVersionNumber} for ${updated.code}. Historical issued quotes remain unchanged.`,
      )
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not publish new rate version.")
    } finally {
      setBusy(false)
    }
  }

  const carrierOptions = [
    { value: "", label: "Any active carrier" },
    ...carriers.map((c) => ({ value: c.id, label: c.name })),
  ]

  return (
    <div className="flex flex-col gap-6">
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

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-lg font-bold text-navy">
              New effective-dated rate rule
            </CardTitle>
            <CardDescription>
              New rules and rate versions affect future quote previews only. Issued or accepted
              quotes keep their snapshotted totals.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={createForm.handleSubmit(handleCreateRule)}
              className="grid gap-3 sm:grid-cols-2"
              noValidate
            >
              <FormTextField
                control={createForm.control}
                name="code"
                label="Code"
                labelClassName="uppercase"
                placeholder="CN-NG-AIR-STD"
              />
              <FormTextField
                control={createForm.control}
                name="name"
                label="Rule name"
                labelClassName="uppercase"
                placeholder="China to Nigeria Standard Air"
              />
              <FormSelectField
                control={createForm.control}
                name="service"
                label="Service"
                labelClassName="uppercase"
                options={SERVICE_OPTIONS}
              />
              <FormSelectField
                control={createForm.control}
                name="carrierId"
                label="Carrier (optional)"
                labelClassName="uppercase"
                options={carrierOptions}
              />
              <FormTextField
                control={createForm.control}
                name="originZone"
                label="Origin zone"
                labelClassName="uppercase"
              />
              <FormTextField
                control={createForm.control}
                name="destinationZone"
                label="Destination zone"
                labelClassName="uppercase"
              />
              <FormTextField
                control={createForm.control}
                name="currency"
                label="Currency"
                labelClassName="uppercase"
                maxLength={3}
              />
              <FormTextField
                control={createForm.control}
                name="baseChargeMinor"
                type="number"
                min={0}
                label="Base charge (minor units)"
                labelClassName="uppercase"
              />
              <FormTextField
                control={createForm.control}
                name="perKgMinor"
                type="number"
                min={0}
                label="Per-kg rate (minor units)"
                labelClassName="uppercase"
              />
              <FormTextField
                control={createForm.control}
                name="minChargeMinor"
                type="number"
                min={0}
                label="Minimum charge (minor units)"
                labelClassName="uppercase"
              />
              <FormTextField
                control={createForm.control}
                name="fuelSurchargeBps"
                type="number"
                min={0}
                max={10000}
                label="Fuel surcharge (bps)"
                labelClassName="uppercase"
              />
              <FormTextField
                control={createForm.control}
                name="estimatedMarginBps"
                type="number"
                min={0}
                max={9000}
                label="Estimated margin (bps)"
                labelClassName="uppercase"
              />
              <div className="sm:col-span-2">
                <Button
                  type="submit"
                  variant="navy"
                  disabled={busy || createForm.formState.isSubmitting}
                  className="min-h-11 w-full font-semibold"
                >
                  Create & activate rate rule
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-lg font-bold text-navy">
              Rate preview calculator
            </CardTitle>
            <CardDescription>
              Test how active effective-dated rate rules price a prospective shipment.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={previewForm.handleSubmit(handlePreview)}
              className="grid gap-3 sm:grid-cols-2"
              noValidate
            >
              <FormSelectField
                control={previewForm.control}
                name="service"
                label="Service"
                labelClassName="uppercase"
                options={SERVICE_OPTIONS}
              />
              <FormTextField
                control={previewForm.control}
                name="chargeableWeightKg"
                type="number"
                step="0.1"
                min="0.1"
                label="Chargeable weight (kg)"
                labelClassName="uppercase"
              />
              <FormTextField
                control={previewForm.control}
                name="originZone"
                label="Origin zone"
                labelClassName="uppercase"
              />
              <FormTextField
                control={previewForm.control}
                name="destinationZone"
                label="Destination zone"
                labelClassName="uppercase"
              />
              <div className="sm:col-span-2">
                <Button
                  type="submit"
                  variant="navy"
                  disabled={busy || previewForm.formState.isSubmitting}
                  className="min-h-11 w-full font-semibold"
                >
                  Calculate rate preview
                </Button>
              </div>
            </form>

            {previewResult ? (
              <div className="mt-4 rounded-lg border border-border bg-surface p-4 text-sm text-navy">
                <div className="font-semibold">
                  Matched {previewResult.rateRuleCode} (v{previewResult.versionNumber})
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <dt className="text-muted-foreground">Base + Weight</dt>
                  <dd className="text-right font-medium">
                    {formatMinor(
                      previewResult.baseChargeMinor + previewResult.weightChargeMinor,
                      previewResult.currency,
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Fuel Surcharge</dt>
                  <dd className="text-right font-medium">
                    {formatMinor(previewResult.fuelSurchargeMinor, previewResult.currency)}
                  </dd>
                  <dt className="font-semibold text-navy">Customer Total</dt>
                  <dd className="text-right font-bold text-navy">
                    {formatMinor(previewResult.totalCustomerMinor, previewResult.currency)}
                  </dd>
                  <dt className="text-muted-foreground">Est. Margin</dt>
                  <dd className="text-right font-medium">
                    {formatMinor(previewResult.estimatedMarginMinor, previewResult.currency)}
                  </dd>
                </dl>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle as="h2" className="text-lg font-bold text-navy">
            Rate rule versions
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-border">
            {rules.map((rule) => {
              const activeVer =
                rule.versions.find((v) => v.versionNumber === rule.activeVersionNumber) ??
                rule.versions[0]
              return (
                <div key={rule.id} className="p-6">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-navy">{rule.code}</span>
                        <Badge variant="outline" className="text-navy">
                          {rule.status}
                        </Badge>
                        {rule.activeVersionNumber ? (
                          <Badge variant="secondary" className="bg-emerald-100 text-emerald-900">
                            v{rule.activeVersionNumber} active
                          </Badge>
                        ) : null}
                      </div>
                      <h3 className="mt-1 font-semibold text-navy">{rule.name}</h3>
                      <p className="text-xs text-muted-foreground">
                        {rule.service} · {rule.originZone} to {rule.destinationZone}
                        {rule.carrierName ? ` · Carrier: ${rule.carrierName}` : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {activeVer ? (
                        <>
                          <label htmlFor={`ver-perkg-${rule.id}`} className="sr-only">
                            New per-kg minor rate
                          </label>
                          <Input
                            id={`ver-perkg-${rule.id}`}
                            type="number"
                            min={0}
                            value={versionInputs[rule.id] ?? String(activeVer.perKgMinor)}
                            onChange={(e) =>
                              setVersionInputs((prev) => ({
                                ...prev,
                                [rule.id]: e.target.value,
                              }))
                            }
                            className="w-28 py-1.5 text-xs"
                          />
                          <Button
                            type="button"
                            variant="navy"
                            size="sm"
                            disabled={busy}
                            onClick={() => handlePublishNewVersion(rule)}
                            className="font-semibold"
                          >
                            Publish new version
                          </Button>
                        </>
                      ) : null}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleToggleStatus(rule)}
                        className="font-semibold text-navy"
                      >
                        {rule.status === "active" ? "Pause rule" : "Activate rule"}
                      </Button>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {rule.versions.map((ver) => (
                      <span
                        key={ver.id}
                        className="rounded border border-border bg-surface px-2.5 py-1 text-xs text-navy"
                      >
                        v{ver.versionNumber} ({ver.status}):{" "}
                        {formatMinor(ver.baseChargeMinor, ver.currency)} base +{" "}
                        {formatMinor(ver.perKgMinor, ver.currency)}/kg
                      </span>
                    ))}
                  </div>
                </div>
              )
            })}
            {rules.length === 0 ? (
              <div className="px-6 py-8 text-center text-sm text-muted-foreground">
                No rate rules configured yet.
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export function AdminServiceAreasView({
  initialAreas,
  carriers,
}: {
  readonly initialAreas: readonly ServiceAreaProp[]
  readonly carriers: readonly CarrierRowProp[]
}) {
  const router = useRouter()
  const [areas, setAreas] = useState(initialAreas)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const form = useForm<
    z.input<typeof serviceAreaFormSchema>,
    unknown,
    z.output<typeof serviceAreaFormSchema>
  >({
    resolver: zodResolver(serviceAreaFormSchema),
    defaultValues: {
      code: "",
      name: "",
      service: "Ocean freight",
      originCountry: "China",
      originCity: "Shanghai",
      carrierId: "",
      destinationCountry: "United Kingdom",
      destinationCity: "London",
      leadTimeMinDays: 21,
      leadTimeMaxDays: 28,
    },
  })

  async function handleCreate(values: z.output<typeof serviceAreaFormSchema>) {
    setBusy(true)
    setFeedback(null)
    setError(null)
    try {
      const created = await webApiFetch<ServiceAreaProp>("/service-areas", {
        method: "POST",
        body: JSON.stringify({
          code: values.code,
          name: values.name,
          originCountry: values.originCountry,
          originCity: values.originCity.trim() || null,
          destinationCountry: values.destinationCountry,
          destinationCity: values.destinationCity.trim() || null,
          service: values.service,
          carrierId: values.carrierId || null,
          leadTimeMinDays: values.leadTimeMinDays,
          leadTimeMaxDays: values.leadTimeMaxDays,
          status: "active",
        }),
      })
      setAreas((prev) => [created, ...prev])
      form.reset({ ...form.getValues(), code: "", name: "" })
      setFeedback(`Added corridor ${created.code}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add service area.")
    } finally {
      setBusy(false)
    }
  }

  async function handleToggle(area: ServiceAreaProp) {
    setBusy(true)
    setFeedback(null)
    setError(null)
    const nextStatus = area.status === "active" ? "paused" : "active"
    try {
      const updated = await webApiFetch<ServiceAreaProp>(`/service-areas/${area.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      })
      setAreas((prev) => prev.map((item) => (item.id === area.id ? updated : item)))
      setFeedback(`Corridor ${updated.code} marked ${updated.status}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update service area.")
    } finally {
      setBusy(false)
    }
  }

  const carrierOptions = [
    { value: "", label: "Any active carrier" },
    ...carriers.map((c) => ({ value: c.id, label: c.name })),
  ]

  return (
    <div className="flex flex-col gap-6">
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

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-lg font-bold text-navy">
            Add coverage corridor
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={form.handleSubmit(handleCreate)}
            className="grid gap-3 sm:grid-cols-3"
            noValidate
          >
            <FormTextField
              control={form.control}
              name="code"
              label="Code"
              labelClassName="uppercase"
              placeholder="SHA-LON-SEA"
            />
            <FormTextField
              control={form.control}
              name="name"
              label="Corridor name"
              labelClassName="uppercase"
              placeholder="Shanghai to London Ocean"
            />
            <FormSelectField
              control={form.control}
              name="service"
              label="Service mode"
              labelClassName="uppercase"
              options={SERVICE_OPTIONS}
            />
            <FormTextField
              control={form.control}
              name="originCountry"
              label="Origin country"
              labelClassName="uppercase"
            />
            <FormTextField
              control={form.control}
              name="originCity"
              label="Origin city"
              labelClassName="uppercase"
            />
            <FormSelectField
              control={form.control}
              name="carrierId"
              label="Default carrier"
              labelClassName="uppercase"
              options={carrierOptions}
            />
            <FormTextField
              control={form.control}
              name="destinationCountry"
              label="Destination country"
              labelClassName="uppercase"
            />
            <FormTextField
              control={form.control}
              name="destinationCity"
              label="Destination city"
              labelClassName="uppercase"
            />
            <div className="grid grid-cols-2 gap-2">
              <FormTextField
                control={form.control}
                name="leadTimeMinDays"
                type="number"
                min={1}
                label="Min days"
                labelClassName="uppercase"
              />
              <FormTextField
                control={form.control}
                name="leadTimeMaxDays"
                type="number"
                min={1}
                label="Max days"
                labelClassName="uppercase"
              />
            </div>
            <div className="sm:col-span-3">
              <Button
                type="submit"
                variant="navy"
                disabled={busy || form.formState.isSubmitting}
                className="min-h-11 px-5 font-semibold"
              >
                Add service corridor
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle as="h2" className="text-lg font-bold text-navy">
            Active & paused service areas
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface text-xs tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th className="px-6 py-3">Corridor</th>
                  <th className="px-6 py-3">Mode</th>
                  <th className="px-6 py-3">Lane</th>
                  <th className="px-6 py-3">Transit SLA</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {areas.map((area) => (
                  <tr key={area.id}>
                    <td className="px-6 py-3">
                      <div className="font-semibold text-navy">{area.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{area.code}</div>
                    </td>
                    <td className="px-6 py-3 text-navy">{area.service}</td>
                    <td className="px-6 py-3 text-navy">
                      {[area.originCity, area.originCountry].filter(Boolean).join(", ")} to{" "}
                      {[area.destinationCity, area.destinationCountry].filter(Boolean).join(", ")}
                    </td>
                    <td className="px-6 py-3 text-navy">
                      {area.leadTimeMinDays}–{area.leadTimeMaxDays} days
                    </td>
                    <td className="px-6 py-3">
                      <Badge variant="outline" className="text-navy">
                        {area.status}
                      </Badge>
                    </td>
                    <td className="px-6 py-3 text-right">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleToggle(area)}
                        className="font-semibold text-navy"
                      >
                        {area.status === "active" ? "Pause" : "Activate"}
                      </Button>
                    </td>
                  </tr>
                ))}
                {areas.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-muted-foreground">
                      No service areas configured yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export function AdminNotificationTemplatesView({
  initialTemplates,
}: {
  readonly initialTemplates: readonly NotificationTemplateProp[]
}) {
  const router = useRouter()
  const [templates, setTemplates] = useState(initialTemplates)
  const [selectedId, setSelectedId] = useState(initialTemplates[0]?.id ?? "")
  const selected = templates.find((t) => t.id === selectedId) ?? templates[0] ?? null
  const activeVersion =
    selected?.versions.find((v) => v.versionNumber === selected.activeVersionNumber) ??
    selected?.versions[0] ??
    null

  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const publishForm = useForm<z.infer<typeof templatePublishSchema>>({
    resolver: zodResolver(templatePublishSchema),
    defaultValues: {
      subjectTemplate: activeVersion?.subjectTemplate ?? "",
      bodyTemplate: activeVersion?.bodyTemplate ?? "",
      changeNote: "",
    },
  })

  const testForm = useForm<z.infer<typeof templateTestFormSchema>>({
    resolver: zodResolver(templateTestFormSchema),
    defaultValues: {
      recipientEmail: "",
    },
  })

  function selectTemplate(tpl: NotificationTemplateProp) {
    setSelectedId(tpl.id)
    const ver =
      tpl.versions.find((v) => v.versionNumber === tpl.activeVersionNumber) ?? tpl.versions[0]
    publishForm.reset({
      subjectTemplate: ver?.subjectTemplate ?? "",
      bodyTemplate: ver?.bodyTemplate ?? "",
      changeNote: "",
    })
    setFeedback(null)
    setError(null)
  }

  async function handlePublish(values: z.infer<typeof templatePublishSchema>) {
    if (!selected) return
    setBusy(true)
    setFeedback(null)
    setError(null)
    try {
      const updated = await webApiFetch<NotificationTemplateProp>(
        `/notification-templates/${selected.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            publishDraft: true,
            draft: {
              subjectTemplate: values.subjectTemplate,
              bodyTemplate: values.bodyTemplate,
              changeNote: values.changeNote.trim() || null,
            },
          }),
        },
      )
      setTemplates((prev) => prev.map((t) => (t.id === selected.id ? updated : t)))
      publishForm.setValue("changeNote", "")
      setFeedback(`Published version v${updated.activeVersionNumber} of ${updated.templateKey}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not publish template version.")
    } finally {
      setBusy(false)
    }
  }

  async function handleTestSend(values: z.infer<typeof templateTestFormSchema>) {
    if (!selected) return
    setBusy(true)
    setFeedback(null)
    setError(null)
    try {
      const sampleVars: Record<string, string> = {}
      for (const variableName of activeVersion?.variables ?? []) {
        sampleVars[variableName] = `[sample-${variableName}]`
      }
      const result = await webApiFetch<{
        templateKey: string
        versionNumber: number
        recipientEmail: string
      }>(`/notification-templates/${selected.id}/test`, {
        method: "POST",
        body: JSON.stringify({
          recipientEmail: values.recipientEmail,
          variables: sampleVars,
        }),
      })
      setFeedback(
        `Dispatched verified staff test for ${result.templateKey} (v${result.versionNumber}) to ${result.recipientEmail}.`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send test notification.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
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

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-base font-bold text-navy">
              Templates
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => selectTemplate(tpl)}
                className={`w-full rounded-lg border px-3 py-2.5 text-left text-sm ${
                  selected?.id === tpl.id
                    ? "border-navy bg-surface font-semibold text-navy"
                    : "border-border bg-white text-navy hover:bg-surface"
                }`}
              >
                <div>{tpl.name}</div>
                <div className="font-mono text-xs text-muted-foreground">
                  {tpl.templateKey} · v{tpl.activeVersionNumber}
                </div>
              </button>
            ))}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6 lg:col-span-2">
          {selected ? (
            <>
              <Card>
                <CardHeader>
                  <CardTitle as="h2" className="text-lg font-bold text-navy">
                    {selected.name}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Key: <span className="font-mono">{selected.templateKey}</span> · Active version:
                    v{selected.activeVersionNumber}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={publishForm.handleSubmit(handlePublish)}
                    className="flex flex-col gap-4"
                    noValidate
                  >
                    <FormTextField
                      control={publishForm.control}
                      name="subjectTemplate"
                      label="Subject template"
                      labelClassName="uppercase"
                    />
                    <FormTextareaField
                      control={publishForm.control}
                      name="bodyTemplate"
                      label="Body template"
                      labelClassName="uppercase"
                      rows={5}
                    />
                    <FormTextField
                      control={publishForm.control}
                      name="changeNote"
                      label="Version change note"
                      labelClassName="uppercase"
                      placeholder="Updated SLA expectations wording"
                    />
                    <Button
                      type="submit"
                      variant="navy"
                      disabled={busy || publishForm.formState.isSubmitting}
                      className="min-h-11 w-fit px-5 font-semibold"
                    >
                      Publish new template version
                    </Button>
                  </form>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle as="h2" className="text-base font-bold text-navy">
                    Send verified staff test
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Test notifications are restricted to active, verified ShipSwift staff accounts
                    and are recorded in the audit log.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={testForm.handleSubmit(handleTestSend)}
                    className="flex flex-col gap-3 sm:flex-row sm:items-start"
                    noValidate
                  >
                    <FormTextField
                      control={testForm.control}
                      name="recipientEmail"
                      type="email"
                      label="Verified staff email"
                      srOnlyLabel
                      containerClassName="flex-1"
                      placeholder="operations.pilot@shipswift.example"
                    />
                    <Button
                      type="submit"
                      variant="navy"
                      disabled={busy || testForm.formState.isSubmitting}
                      className="min-h-11 px-4 font-semibold"
                    >
                      Send test email
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="p-6 text-sm text-muted-foreground">
                No notification templates available.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

export function AdminIntegrationsView({
  initialIntegrations,
}: {
  readonly initialIntegrations: readonly IntegrationConnectionProp[]
}) {
  const router = useRouter()
  const [integrations, setIntegrations] = useState(initialIntegrations)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [events, setEvents] = useState<readonly IntegrationEventDto[]>([])
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function inspectEvents(integrationId: string) {
    setBusy(true)
    setError(null)
    setSelectedId(integrationId)
    try {
      const result = await webApiFetch<{
        integration: IntegrationConnectionProp
        events: readonly IntegrationEventDto[]
      }>(`/integrations/${integrationId}/events`)
      setEvents(result.events)
      setIntegrations((prev) =>
        prev.map((item) => (item.id === integrationId ? result.integration : item)),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load integration events.")
    } finally {
      setBusy(false)
    }
  }

  async function handleRetry(integrationId: string, eventId: string) {
    setBusy(true)
    setError(null)
    setFeedback(null)
    try {
      await webApiFetch(`/integrations/${integrationId}/events/${eventId}/retry`, {
        method: "POST",
        body: JSON.stringify({ reason: "Triggered from admin integration health console" }),
      })
      setFeedback("Requeued failed integration event for worker execution.")
      await inspectEvents(integrationId)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not retry integration event.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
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

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle as="h2" className="text-lg font-bold text-navy">
            Provider connections & health
          </CardTitle>
          <CardDescription className="text-xs">
            Secrets remain strictly server-side in environment configuration. Only sanitized
            metadata and event diagnostics are displayed here.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-border">
            {integrations.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 px-6 py-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-navy">{item.name}</span>
                    <Badge
                      variant="secondary"
                      className={
                        item.healthStatus === "healthy"
                          ? "bg-emerald-100 text-emerald-900"
                          : item.healthStatus === "degraded"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-slate-200 text-slate-800"
                      }
                    >
                      {item.healthStatus}
                    </Badge>
                    {item.openFailureCount > 0 ? (
                      <Badge variant="destructive">{item.openFailureCount} failed event(s)</Badge>
                    ) : null}
                  </div>
                  <div className="mt-1 font-mono text-xs text-muted-foreground">
                    {item.providerKey} · {item.endpointSummary ?? "not configured"}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="navy"
                  disabled={busy}
                  onClick={() => inspectEvents(item.id)}
                  className="min-h-11 px-4 text-xs font-semibold"
                >
                  Inspect events
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {selectedId ? (
        <Card>
          <CardHeader className="border-b border-border">
            <CardTitle as="h2" className="text-lg font-bold text-navy">
              Sanitized event inspector
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-border">
              {events.map((evt) => (
                <div
                  key={evt.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 text-sm"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-navy">
                        {evt.eventType}
                      </span>
                      <Badge variant="outline" className="text-navy">
                        {evt.source}
                      </Badge>
                      <Badge variant="outline" className="text-navy">
                        {evt.status}
                      </Badge>
                    </div>
                    {evt.lastError ? (
                      <div className="text-xs font-medium text-red-800">{evt.lastError}</div>
                    ) : null}
                  </div>
                  {evt.retryable ? (
                    <Button
                      type="button"
                      variant="navy"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleRetry(selectedId, evt.id)}
                      className="font-semibold"
                    >
                      Retry event
                    </Button>
                  ) : null}
                </div>
              ))}
              {events.length === 0 ? (
                <div className="px-6 py-8 text-center text-sm text-muted-foreground">
                  No recent events recorded for this provider.
                </div>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
