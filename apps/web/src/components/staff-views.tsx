"use client"

import { ArrowRight } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type FormEvent, useState } from "react"

import { SERVICE_MODES } from "@/contracts/common"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type { PublicInquiryRecord } from "@/server/modules/communications/domain/email"
import type {
  AuditEntryDetail,
  BillingProfileDetail,
  CompanyDetail,
  CompanyMemberDetail,
} from "@/server/modules/identity/application/ports"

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

export function StaffCustomerDetailEditor({
  company,
  billingProfile,
  members,
  canEditCustomer,
}: {
  readonly company: CompanyDetail
  readonly billingProfile: BillingProfileDetail | null
  readonly members: readonly CompanyMemberDetail[]
  readonly canEditCustomer: boolean
}) {
  const router = useRouter()
  const [defaultService, setDefaultService] = useState(company.defaultService)
  const [defaultLane, setDefaultLane] = useState(company.defaultLane ?? "")
  const [primaryEmail, setPrimaryEmail] = useState(company.primaryEmail ?? "")
  const [phone, setPhone] = useState(company.phone ?? "")
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setStatus(null)
    setError(null)
    try {
      await webApiFetch(`/customers/${company.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          defaultService,
          defaultLane: defaultLane.trim() || null,
          primaryEmail: primaryEmail.trim() || null,
          phone: phone.trim() || null,
        }),
      })
      setStatus("Customer operational profile updated.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update customer record.")
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="space-y-4 rounded-xl border border-border bg-white p-6"
        >
          <h2 className="text-base font-bold text-navy">Operational customer profile</h2>
          <label className="text-ink block text-xs font-bold">
            Default service
            <select
              disabled={!canEditCustomer}
              value={defaultService}
              onChange={(event) => setDefaultService(event.target.value)}
              className="disabled:bg-surface mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            >
              {SERVICE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </label>
          <label className="text-ink block text-xs font-bold">
            Primary lane
            <input
              disabled={!canEditCustomer}
              value={defaultLane}
              onChange={(event) => setDefaultLane(event.target.value)}
              className="disabled:bg-surface mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Primary contact email
            <input
              disabled={!canEditCustomer}
              type="email"
              value={primaryEmail}
              onChange={(event) => setPrimaryEmail(event.target.value)}
              className="disabled:bg-surface mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Phone
            <input
              disabled={!canEditCustomer}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              className="disabled:bg-surface mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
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
            <button
              type="submit"
              className="min-h-10 rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep"
            >
              Save customer updates
            </button>
          ) : null}
        </form>

        <div className="space-y-4 rounded-xl border border-border bg-white p-6 text-xs">
          <h2 className="text-base font-bold text-navy">Billing identity & team</h2>
          {billingProfile ? (
            <dl className="space-y-2 border-b border-border pb-4">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Billing entity</dt>
                <dd className="text-ink font-bold">{billingProfile.billingName}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Billing email</dt>
                <dd className="text-ink font-bold">{billingProfile.billingEmail}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Currency</dt>
                <dd className="text-ink font-bold">{billingProfile.currency}</dd>
              </div>
            </dl>
          ) : null}

          <div className="space-y-2">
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
        </div>
      </div>
    </div>
  )
}

export function StaffInquiriesAndActivity({
  inquiries: initialInquiries,
  auditLogs,
  canResolveInquiries,
}: {
  readonly inquiries: readonly PublicInquiryRecord[]
  readonly auditLogs: readonly AuditEntryDetail[]
  readonly canResolveInquiries: boolean
}) {
  const router = useRouter()
  const [inquiries, setInquiries] = useState(initialInquiries)
  const [error, setError] = useState<string | null>(null)

  async function markResolved(inquiryId: string) {
    setError(null)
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

  return (
    <div className="space-y-8">
      {error ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-4 py-2 text-xs font-semibold text-destructive"
        >
          {error}
        </p>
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
                  <button
                    type="button"
                    onClick={() => void markResolved(inq.id)}
                    className="rounded-md bg-navy px-3 py-1.5 font-bold text-white"
                  >
                    Mark resolved
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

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
