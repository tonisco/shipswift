"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { ArrowRight } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { FormSelectField, FormTextField } from "@/components/ui/form-field"
import { SERVICE_MODES } from "@/contracts/common"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type { FailedOutboxJobView } from "@/server/jobs/ports"
import type { PublicInquiryRecord } from "@/server/modules/communications/domain/email"
import type {
  AuditEntryDetail,
  BillingProfileDetail,
  CompanyDetail,
  CompanyMemberDetail,
  DeletionRequestDetail,
} from "@/server/modules/identity/application/ports"
import type { QuoteRequestView } from "@/server/modules/quotes/domain/quote"

export function StaffCustomersDirectory({
  customers,
}: {
  readonly customers: readonly CompanyDetail[]
}) {
  if (customers.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-white p-8 text-sm text-muted-foreground">
        No customer companies are currently assigned to your staff account.
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-surface text-muted-foreground">
            <tr>
              <th className="px-6 py-3 font-bold">Company</th>
              <th className="px-6 py-3 font-bold">Country</th>
              <th className="px-6 py-3 font-bold">Default service</th>
              <th className="px-6 py-3 font-bold">Primary lane</th>
              <th className="px-6 py-3 text-right font-bold">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {customers.map((company) => (
              <tr key={company.id}>
                <td className="px-6 py-3.5">
                  <div className="font-bold text-navy">{company.name}</div>
                  <div className="text-muted-foreground">{company.primaryEmail ?? "No email"}</div>
                </td>
                <td className="px-6 py-3.5">{company.country}</td>
                <td className="px-6 py-3.5">{company.defaultService}</td>
                <td className="px-6 py-3.5">{company.defaultLane ?? "Unset"}</td>
                <td className="px-6 py-3.5 text-right">
                  <Link
                    href={`/admin/customers/${company.id}`}
                    className="inline-flex items-center gap-1.5 font-bold text-orange-text hover:underline"
                  >
                    <span>Open</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const customerProfileFormSchema = z.object({
  defaultService: z.string().min(1),
  defaultLane: z.string().max(120),
  primaryEmail: z.string().max(150),
  phone: z.string().max(40),
})

export function StaffCustomerDetailEditor({
  company,
  billingProfile,
  members,
  quotes = [],
  canEditCustomer,
}: {
  readonly company: CompanyDetail
  readonly billingProfile: BillingProfileDetail | null
  readonly members: readonly CompanyMemberDetail[]
  readonly quotes?: readonly QuoteRequestView[]
  readonly canEditCustomer: boolean
}) {
  const router = useRouter()
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof customerProfileFormSchema>,
    unknown,
    z.output<typeof customerProfileFormSchema>
  >({
    resolver: zodResolver(customerProfileFormSchema),
    defaultValues: {
      defaultService: company.defaultService,
      defaultLane: company.defaultLane ?? "",
      primaryEmail: company.primaryEmail ?? "",
      phone: company.phone ?? "",
    },
  })

  async function onSubmit(values: z.output<typeof customerProfileFormSchema>) {
    setStatus(null)
    setError(null)
    try {
      await webApiFetch(`/customers/${company.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          defaultService: values.defaultService,
          defaultLane: values.defaultLane.trim() || null,
          primaryEmail: values.primaryEmail.trim() || null,
          phone: values.phone.trim() || null,
        }),
      })
      setStatus("Customer operational profile updated.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update customer record.")
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardContent className="p-6">
            <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
              <h2 className="text-base font-bold text-navy">Operational customer profile</h2>
              <FormSelectField
                control={control}
                name="defaultService"
                disabled={!canEditCustomer}
                label="Default service"
                labelClassName="text-xs font-bold text-ink"
                options={SERVICE_MODES.map((mode) => ({ value: mode, label: mode }))}
              />
              <FormTextField
                control={control}
                name="defaultLane"
                disabled={!canEditCustomer}
                label="Primary lane"
                labelClassName="text-xs font-bold text-ink"
              />
              <FormTextField
                control={control}
                name="primaryEmail"
                disabled={!canEditCustomer}
                type="email"
                label="Primary contact email"
                labelClassName="text-xs font-bold text-ink"
              />
              <FormTextField
                control={control}
                name="phone"
                disabled={!canEditCustomer}
                label="Phone"
                labelClassName="text-xs font-bold text-ink"
              />
              {status ? (
                <p role="status" className="text-xs font-semibold text-emerald-900">
                  {status}
                </p>
              ) : null}
              {error ? (
                <p role="alert" className="text-xs font-semibold text-destructive">
                  {error}
                </p>
              ) : null}
              {canEditCustomer ? (
                <div>
                  <Button
                    type="submit"
                    disabled={isSubmitting}
                    className="min-h-10 px-4 text-xs font-bold text-navy-deep"
                  >
                    Save customer updates
                  </Button>
                </div>
              ) : null}
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex flex-col gap-4 p-6 text-xs">
            <h2 className="text-base font-bold text-navy">Billing identity & team</h2>
            {billingProfile ? (
              <dl className="flex flex-col gap-2 border-b border-border pb-4">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Billing entity</dt>
                  <dd className="font-bold text-ink">{billingProfile.billingName}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Billing email</dt>
                  <dd className="font-bold text-ink">{billingProfile.billingEmail}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Currency</dt>
                  <dd className="font-bold text-ink">{billingProfile.currency}</dd>
                </div>
              </dl>
            ) : null}

            <div className="flex flex-col gap-2">
              <div className="font-bold text-navy">Active company contacts</div>
              {members.length === 0 ? (
                <p className="text-muted-foreground">Restricted or no members visible.</p>
              ) : (
                members.map((member) => (
                  <div key={member.id} className="flex justify-between gap-2">
                    <span>
                      {member.name} ({member.email})
                    </span>
                    <span className="font-semibold text-muted-foreground">{member.role}</span>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-navy">Customer quotes</h2>
            <Link
              href={`/admin/quotes?companyId=${company.id}`}
              className="text-xs font-bold text-orange-text hover:underline"
            >
              View all quotes for {company.name} →
            </Link>
          </div>
          {quotes.length === 0 ? (
            <p className="mt-3 text-xs text-muted-foreground">
              No quote requests recorded for this company yet.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-border text-xs">
              {quotes.map((quote) => (
                <Link
                  key={quote.id}
                  href={`/admin/quotes/${quote.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 hover:bg-slate-50"
                >
                  <div>
                    <span className="font-bold text-navy">{quote.reference}</span>{" "}
                    <span className="text-muted-foreground">
                      · {quote.origin} → {quote.destination} ({quote.service})
                    </span>
                  </div>
                  <Badge variant="secondary" className="font-semibold text-navy capitalize">
                    {quote.status.replace("_", " ")}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-6">
          <h3 className="text-sm font-bold text-navy">Documents, billing & support shortcuts</h3>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
            <Link
              href={`/admin/documents/upload?companyId=${company.id}`}
              className="rounded-md border border-border bg-surface px-3 py-2 text-navy hover:bg-white"
            >
              Upload customer document
            </Link>
            <Link
              href={`/admin/documents?q=${encodeURIComponent(company.name)}`}
              className="rounded-md border border-border bg-surface px-3 py-2 text-navy hover:bg-white"
            >
              Customer documents
            </Link>
            <Link
              href={`/admin/invoices?q=${encodeURIComponent(company.name)}`}
              className="rounded-md border border-border bg-surface px-3 py-2 text-navy hover:bg-white"
            >
              Customer invoices
            </Link>
            <Link
              href="/admin/claims"
              className="rounded-md border border-border bg-surface px-3 py-2 text-navy hover:bg-white"
            >
              Claims
            </Link>
            <Link
              href="/admin/support"
              className="rounded-md border border-border bg-surface px-3 py-2 text-navy hover:bg-white"
            >
              Support tickets
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export function StaffInquiriesAndActivity({
  inquiries: initialInquiries,
  auditLogs,
  failedJobs: initialFailedJobs = [],
  deletionRequests: initialDeletionRequests = [],
  canResolveInquiries,
  canManageOpsQueues = false,
}: {
  readonly inquiries: readonly PublicInquiryRecord[]
  readonly auditLogs: readonly AuditEntryDetail[]
  readonly failedJobs?: readonly FailedOutboxJobView[]
  readonly deletionRequests?: readonly DeletionRequestDetail[]
  readonly canResolveInquiries: boolean
  readonly canManageOpsQueues?: boolean
}) {
  const router = useRouter()
  const [inquiries, setInquiries] = useState(initialInquiries)
  const [failedJobs, setFailedJobs] = useState(initialFailedJobs)
  const [deletionRequests, setDeletionRequests] = useState(initialDeletionRequests)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  async function markResolved(inquiryId: string) {
    setError(null)
    setStatusMessage(null)
    try {
      const updated = await webApiFetch<PublicInquiryRecord>(`/inquiries/${inquiryId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "resolved", resolutionNotes: "Reviewed by operations" }),
      })
      setInquiries((current) => current.map((item) => (item.id === inquiryId ? updated : item)))
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update inquiry status.")
    }
  }

  async function replayFailedJob(jobId: string) {
    setError(null)
    setStatusMessage(null)
    try {
      await webApiFetch(`/jobs/failed/${jobId}/replay`, { method: "POST" })
      setFailedJobs((current) => current.filter((job) => job.id !== jobId))
      setStatusMessage("Background job queued for replay.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to replay background job.")
    }
  }

  async function completeDeletionRequest(requestId: string) {
    setError(null)
    setStatusMessage(null)
    try {
      const updated = await webApiFetch<DeletionRequestDetail>(`/deletion-requests/${requestId}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "completed",
          resolutionNotes: "Verified and completed by ShipSwift operations.",
        }),
      })
      setDeletionRequests((current) =>
        current.map((item) => (item.id === requestId ? updated : item)),
      )
      setStatusMessage("Deletion request marked completed.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update deletion request.")
    }
  }

  return (
    <div className="space-y-8">
      {statusMessage ? (
        <p
          role="status"
          className="rounded-md bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-900"
        >
          {statusMessage}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-4 py-2 text-xs font-semibold text-destructive"
        >
          {error}
        </p>
      ) : null}

      {canManageOpsQueues ? (
        <section className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="border-b border-border px-6 py-4">
            <h2 className="text-base font-bold text-navy">Failed background jobs</h2>
          </div>
          {failedJobs.length === 0 ? (
            <p className="p-6 text-xs text-muted-foreground">No failed outbox jobs in queue.</p>
          ) : (
            <div className="divide-y divide-border text-xs">
              {failedJobs.map((job) => (
                <div
                  key={job.id}
                  className="flex flex-wrap items-start justify-between gap-4 px-6 py-4"
                >
                  <div className="max-w-2xl space-y-1">
                    <div className="font-mono font-bold text-navy">{job.eventType}</div>
                    <div className="text-muted-foreground">
                      {job.aggregateType} · {job.aggregateId} · Failures: {job.failedAttempts}
                    </div>
                    {job.lastError ? <p className="text-destructive">{job.lastError}</p> : null}
                  </div>
                  <Button
                    type="button"
                    variant="navy"
                    size="sm"
                    onClick={() => void replayFailedJob(job.id)}
                    className="font-bold"
                  >
                    Retry job
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {canManageOpsQueues ? (
        <section className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="border-b border-border px-6 py-4">
            <h2 className="text-base font-bold text-navy">Account deletion requests</h2>
          </div>
          {deletionRequests.length === 0 ? (
            <p className="p-6 text-xs text-muted-foreground">
              No account deletion requests recorded.
            </p>
          ) : (
            <div className="divide-y divide-border text-xs">
              {deletionRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-start justify-between gap-4 px-6 py-4"
                >
                  <div className="max-w-2xl space-y-1">
                    <div className="font-bold text-navy">
                      {req.email} · {req.status}
                    </div>
                    <div className="text-muted-foreground">
                      Source: {req.source} · {new Date(req.createdAt).toLocaleString()}
                    </div>
                    <p className="text-ink">{req.retainedSummary}</p>
                  </div>
                  {req.status !== "completed" ? (
                    <Button
                      type="button"
                      variant="navy"
                      size="sm"
                      onClick={() => void completeDeletionRequest(req.id)}
                      className="font-bold"
                    >
                      Mark completed
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-border bg-white">
        <div className="border-b border-border px-6 py-4">
          <h2 className="text-base font-bold text-navy">Public contact inquiries queue</h2>
        </div>
        {inquiries.length === 0 ? (
          <p className="p-6 text-xs text-muted-foreground">No public inquiries logged yet.</p>
        ) : (
          <div className="divide-y divide-border text-xs">
            {inquiries.map((inq) => (
              <div
                key={inq.id}
                className="flex flex-wrap items-start justify-between gap-4 px-6 py-4"
              >
                <div className="max-w-2xl space-y-1">
                  <div className="font-bold text-navy">
                    {inq.topic} — {inq.companyName}
                  </div>
                  <div className="text-muted-foreground">
                    {inq.name} ({inq.email}) · Status: <strong>{inq.status}</strong>
                  </div>
                  <p className="text-ink">{inq.message}</p>
                </div>
                {canResolveInquiries && inq.status !== "resolved" ? (
                  <Button
                    type="button"
                    variant="navy"
                    size="sm"
                    onClick={() => void markResolved(inq.id)}
                    className="font-bold"
                  >
                    Mark resolved
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      {canManageOpsQueues ? (
        <section className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="border-b border-border px-6 py-4">
            <h2 className="text-base font-bold text-navy">Failed background jobs</h2>
          </div>
          {failedJobs.length === 0 ? (
            <p className="p-6 text-xs text-muted-foreground">No failed outbox jobs in queue.</p>
          ) : (
            <div className="divide-y divide-border text-xs">
              {failedJobs.map((job) => (
                <div
                  key={job.id}
                  className="flex flex-wrap items-start justify-between gap-4 px-6 py-4"
                >
                  <div className="max-w-2xl space-y-1">
                    <div className="font-mono font-bold text-navy">{job.eventType}</div>
                    <div className="text-muted-foreground">
                      {job.aggregateType} · {job.aggregateId} · Failures: {job.failedAttempts}
                    </div>
                    {job.lastError ? <p className="text-destructive">{job.lastError}</p> : null}
                  </div>
                  <Button
                    type="button"
                    variant="navy"
                    size="sm"
                    onClick={() => void replayFailedJob(job.id)}
                    className="font-bold"
                  >
                    Retry job
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {canManageOpsQueues ? (
        <section className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="border-b border-border px-6 py-4">
            <h2 className="text-base font-bold text-navy">Account deletion requests</h2>
          </div>
          {deletionRequests.length === 0 ? (
            <p className="p-6 text-xs text-muted-foreground">
              No account deletion requests recorded.
            </p>
          ) : (
            <div className="divide-y divide-border text-xs">
              {deletionRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-start justify-between gap-4 px-6 py-4"
                >
                  <div className="max-w-2xl space-y-1">
                    <div className="font-bold text-navy">
                      {req.email} · {req.status}
                    </div>
                    <div className="text-muted-foreground">
                      Source: {req.source} · {new Date(req.createdAt).toLocaleString()}
                    </div>
                    <p className="text-ink">{req.retainedSummary}</p>
                  </div>
                  {req.status !== "completed" ? (
                    <Button
                      type="button"
                      variant="navy"
                      size="sm"
                      onClick={() => void completeDeletionRequest(req.id)}
                      className="font-bold"
                    >
                      Mark completed
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-border bg-white">
        <div className="border-b border-border px-6 py-4">
          <h2 className="text-base font-bold text-navy">Scoped audit activity log</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface text-muted-foreground">
              <tr>
                <th className="px-6 py-3 font-bold">Action</th>
                <th className="px-6 py-3 font-bold">Resource</th>
                <th className="px-6 py-3 font-bold">Actor</th>
                <th className="px-6 py-3 font-bold">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {auditLogs.map((entry) => (
                <tr key={entry.id}>
                  <td className="px-6 py-3 font-mono font-semibold text-navy">{entry.action}</td>
                  <td className="px-6 py-3 text-muted-foreground">
                    {entry.resourceType}
                    {entry.resourceId ? ` · ${entry.resourceId}` : ""}
                  </td>
                  <td className="px-6 py-3 font-mono text-muted-foreground">
                    {entry.actorId ?? "anonymous"}
                  </td>
                  <td className="px-6 py-3 text-muted-foreground">
                    {new Date(entry.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
