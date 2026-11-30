"use client"

import {
  ArrowRight,
  Building2,
  CreditCard,
  Shield,
  SlidersHorizontal,
  Trash2,
  Users,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type FormEvent, useState } from "react"

import { SERVICE_MODES } from "@/contracts/common"
import { authClient } from "@/lib/auth-client"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  BillingProfileDetail,
  CompanyDetail,
  CompanyMemberDetail,
  InvitationDetail,
  UserPreferencesDetail,
} from "@/server/modules/identity/application/ports"

export function SettingsIndexCards({
  portal,
  staffRole,
}: {
  readonly portal: "client" | "admin"
  readonly staffRole: string
}) {
  const base = `/${portal}/settings`
  const cards = [
    {
      href: `${base}/company`,
      title: "Company details",
      description: "Legal entity details, address, preferred service, leave or transfer admin.",
      icon: Building2,
    },
    {
      href: `${base}/team`,
      title: "Team & invitations",
      description: "Invite colleagues by email, update roles, and enforce admin ownership.",
      icon: Users,
    },
    {
      href: `${base}/security`,
      title: "Security & two-factor",
      description: "Authenticator 2FA enrollment, recovery codes, and account deletion.",
      icon: Shield,
    },
    {
      href: `${base}/preferences`,
      title: "Notification preferences",
      description: "Email alerts, billing notices, and workspace timezone settings.",
      icon: SlidersHorizontal,
    },
    {
      href: `${base}/billing-settings`,
      title: "Billing identity",
      description: "Invoicing legal entity, tax ID, currency, and billing contact.",
      icon: CreditCard,
    },
  ]

  return (
    <div className="space-y-6">
      {portal === "admin" ? (
        <div className="rounded-xl border border-border bg-white p-5">
          <div className="text-xs font-bold tracking-wider text-orange-text uppercase">
            Staff access · {staffRole}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Use Customers and Activity & Inquiries in the navigation bar for assigned operational
            queues and audit trails.
          </p>
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {cards.map((card) => {
          const Icon = card.icon
          return (
            <Link
              key={card.href}
              href={card.href}
              className="group flex items-start gap-4 rounded-xl border border-border bg-white p-6 transition-shadow hover:shadow-md"
            >
              <span className="bg-surface inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-navy group-hover:bg-orange group-hover:text-navy-deep">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-navy">{card.title}</h2>
                  <ArrowRight
                    className="size-4 text-muted-foreground group-hover:text-orange-text"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {card.description}
                </p>
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}

export function CompanySettingsView({
  company,
  canEdit,
  portal,
}: {
  readonly company: CompanyDetail
  readonly canEdit: boolean
  readonly portal: "client" | "admin"
}) {
  const router = useRouter()
  const [name, setName] = useState(company.name)
  const [legalName, setLegalName] = useState(company.legalName ?? "")
  const [country, setCountry] = useState(company.country)
  const [city, setCity] = useState(company.city ?? "")
  const [addressLine1, setAddressLine1] = useState(company.addressLine1 ?? "")
  const [primaryEmail, setPrimaryEmail] = useState(company.primaryEmail ?? "")
  const [phone, setPhone] = useState(company.phone ?? "")
  const [defaultService, setDefaultService] = useState(company.defaultService)
  const [defaultLane, setDefaultLane] = useState(company.defaultLane ?? "")
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    setStatus(null)
    setError(null)
    setSaving(true)
    try {
      await webApiFetch(`/companies/${company.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          legalName: legalName.trim() || null,
          country: country.trim(),
          city: city.trim() || null,
          addressLine1: addressLine1.trim() || null,
          primaryEmail: primaryEmail.trim() || null,
          phone: phone.trim() || null,
          defaultService,
          defaultLane: defaultLane.trim() || null,
        }),
      })
      setStatus("Company details saved.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update company settings.")
    } finally {
      setSaving(false)
    }
  }

  async function handleLeaveCompany() {
    setStatus(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${company.id}/leave`, { method: "POST" })
      router.push(portal === "admin" ? "/admin/settings" : "/onboarding")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to leave company.")
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={(event) => void handleSave(event)}
        className="space-y-4 rounded-xl border border-border bg-white p-6"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-ink block text-xs font-bold">
            Company name
            <input
              disabled={!canEdit}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Legal name
            <input
              disabled={!canEdit}
              value={legalName}
              onChange={(event) => setLegalName(event.target.value)}
              className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Country
            <input
              disabled={!canEdit}
              required
              value={country}
              onChange={(event) => setCountry(event.target.value)}
              className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            City
            <input
              disabled={!canEdit}
              value={city}
              onChange={(event) => setCity(event.target.value)}
              className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
        </div>

        <label className="text-ink block text-xs font-bold">
          Street address
          <input
            disabled={!canEdit}
            value={addressLine1}
            onChange={(event) => setAddressLine1(event.target.value)}
            className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-ink block text-xs font-bold">
            Primary email
            <input
              disabled={!canEdit}
              type="email"
              value={primaryEmail}
              onChange={(event) => setPrimaryEmail(event.target.value)}
              className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Phone
            <input
              disabled={!canEdit}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Preferred service
            <select
              disabled={!canEdit}
              value={defaultService}
              onChange={(event) => setDefaultService(event.target.value)}
              className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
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
              disabled={!canEdit}
              value={defaultLane}
              onChange={(event) => setDefaultLane(event.target.value)}
              className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
        </div>

        {status ? (
          <p
            role="status"
            className="rounded-md bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900"
          >
            {status}
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}

        {canEdit ? (
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-11 items-center rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
          >
            {saving ? "Saving..." : "Save company changes"}
          </button>
        ) : (
          <p className="text-xs text-muted-foreground">
            Only company administrators can edit company details.
          </p>
        )}
      </form>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-white p-6">
        <div>
          <h2 className="text-sm font-bold text-navy">Leave this company</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Sole administrators must transfer administrator ownership in Team settings before
            leaving.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleLeaveCompany()}
          className="min-h-10 rounded-md border border-border px-4 py-2 text-xs font-bold text-destructive hover:bg-red-50"
        >
          Leave company
        </button>
      </div>
    </div>
  )
}

export function TeamSettingsView({
  companyId,
  currentUserId,
  canManage,
  initialMembers,
  initialInvitations,
}: {
  readonly companyId: string
  readonly currentUserId: string
  readonly canManage: boolean
  readonly initialMembers: readonly CompanyMemberDetail[]
  readonly initialInvitations: readonly InvitationDetail[]
}) {
  const router = useRouter()
  const [members, setMembers] = useState(initialMembers)
  const [invitations, setInvitations] = useState(initialInvitations)
  const [inviteEmail, setInviteEmail] = useState("")
  const [inviteName, setInviteName] = useState("")
  const [inviteRole, setInviteRole] = useState<"customer_member" | "customer_admin">(
    "customer_member",
  )
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [transferTarget, setTransferTarget] = useState<CompanyMemberDetail | null>(null)
  const [transferPassword, setTransferPassword] = useState("")
  const [transferTotpCode, setTransferTotpCode] = useState("")

  async function refreshTeam() {
    const [nextMembers, nextInvites] = await Promise.all([
      webApiFetch<readonly CompanyMemberDetail[]>(`/companies/${companyId}/members`),
      webApiFetch<readonly InvitationDetail[]>(`/companies/${companyId}/invitations`),
    ])
    setMembers(nextMembers)
    setInvitations(nextInvites)
    router.refresh()
  }

  async function handleRoleChange(memberId: string, role: "customer_admin" | "customer_member") {
    setFeedback(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${companyId}/members/${memberId}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      })
      await refreshTeam()
      setFeedback("Member role updated.")
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update role.")
    }
  }

  async function handleRemoveMember(memberId: string) {
    setFeedback(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${companyId}/members/${memberId}`, {
        method: "DELETE",
      })
      await refreshTeam()
      setFeedback("Member removed from company.")
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to remove member.")
    }
  }

  async function handleTransferAdmin(event: FormEvent) {
    event.preventDefault()
    if (!transferTarget) {
      return
    }
    setFeedback(null)
    setError(null)
    try {
      const updated = await webApiFetch<readonly CompanyMemberDetail[]>(
        `/companies/${companyId}/transfer-admin`,
        {
          method: "POST",
          body: JSON.stringify({
            toMemberId: transferTarget.id,
            ...(transferPassword ? { currentPassword: transferPassword } : {}),
            ...(transferTotpCode.trim() ? { totpCode: transferTotpCode.trim() } : {}),
          }),
        },
      )
      setMembers(updated)
      setTransferTarget(null)
      setTransferPassword("")
      setTransferTotpCode("")
      setFeedback("Administrator role transferred cleanly.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to transfer administrator role.")
    }
  }

  async function handleInvite(event: FormEvent) {
    event.preventDefault()
    setFeedback(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${companyId}/invitations`, {
        method: "POST",
        body: JSON.stringify({
          email: inviteEmail.trim(),
          name: inviteName.trim() || null,
          role: inviteRole,
        }),
      })
      setInviteEmail("")
      setInviteName("")
      await refreshTeam()
      setFeedback("Invitation created and queued for email delivery.")
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to create invitation.")
    }
  }

  async function handleRevokeInvite(invitationId: string) {
    setFeedback(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${companyId}/invitations/${invitationId}`, {
        method: "DELETE",
      })
      await refreshTeam()
      setFeedback("Invitation revoked.")
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to revoke invitation.")
    }
  }

  return (
    <div className="space-y-6">
      {feedback ? (
        <p
          role="status"
          className="rounded-md bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900"
        >
          {feedback}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-4 py-2.5 text-xs font-semibold text-destructive"
        >
          {error}
        </p>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-border bg-white">
        <div className="border-b border-border px-6 py-4">
          <h2 className="text-base font-bold text-navy">Active team members</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface text-muted-foreground">
              <tr>
                <th className="px-6 py-3 font-bold">Member</th>
                <th className="px-6 py-3 font-bold">Role</th>
                <th className="px-6 py-3 font-bold">2FA</th>
                <th className="px-6 py-3 text-right font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {members.map((member) => {
                const isSelf = member.userId === currentUserId
                return (
                  <tr key={member.id}>
                    <td className="px-6 py-3">
                      <div className="text-ink font-bold">{member.name}</div>
                      <div className="text-muted-foreground">{member.email}</div>
                    </td>
                    <td className="px-6 py-3">
                      {canManage ? (
                        <select
                          aria-label={`Role for ${member.email}`}
                          value={member.role}
                          onChange={(event) =>
                            void handleRoleChange(
                              member.id,
                              event.target.value as "customer_admin" | "customer_member",
                            )
                          }
                          className="rounded border border-border bg-white px-2 py-1 text-xs"
                        >
                          <option value="customer_admin">Company Admin</option>
                          <option value="customer_member">Member</option>
                        </select>
                      ) : (
                        <span>{member.role === "customer_admin" ? "Company Admin" : "Member"}</span>
                      )}
                    </td>
                    <td className="px-6 py-3">{member.twoFactorEnabled ? "Enabled" : "Off"}</td>
                    <td className="px-6 py-3 text-right">
                      {canManage && !isSelf ? (
                        <div className="inline-flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setFeedback(null)
                              setError(null)
                              setTransferTarget(member)
                            }}
                            className="hover:bg-surface rounded border border-border px-2.5 py-1 font-semibold text-navy"
                          >
                            Transfer admin
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemoveMember(member.id)}
                            className="rounded border border-red-200 px-2.5 py-1 font-semibold text-destructive hover:bg-red-50"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">
                          {isSelf ? "You" : "Read only"}
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {canManage && transferTarget ? (
          <form
            onSubmit={(event) => void handleTransferAdmin(event)}
            className="bg-surface/60 border-t border-border p-6"
          >
            <h3 className="text-sm font-bold text-navy">
              Confirm administrator transfer to {transferTarget.name} ({transferTarget.email})
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Verify your identity with your current password or 6-digit authenticator code before
              transferring company administrator ownership.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-ink block text-xs font-bold">
                Current password
                <input
                  type="password"
                  value={transferPassword}
                  onChange={(event) => setTransferPassword(event.target.value)}
                  className="mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="text-ink block text-xs font-bold">
                Or 6-digit authenticator code
                <input
                  type="text"
                  inputMode="numeric"
                  value={transferTotpCode}
                  onChange={(event) => setTransferTotpCode(event.target.value)}
                  placeholder="123456"
                  className="mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
                />
              </label>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="submit"
                className="min-h-9 rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
              >
                Confirm admin transfer
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransferTarget(null)
                  setTransferPassword("")
                  setTransferTotpCode("")
                }}
                className="min-h-9 rounded-md border border-border bg-white px-4 py-2 text-xs font-semibold text-navy"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}
      </section>

      {canManage ? (
        <section className="rounded-xl border border-border bg-white p-6">
          <h2 className="text-base font-bold text-navy">Invite a teammate</h2>
          <form
            onSubmit={(event) => void handleInvite(event)}
            className="mt-4 grid gap-3 sm:grid-cols-4"
          >
            <input
              type="email"
              required
              placeholder="teammate@company.com"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              className="rounded-md border border-border px-3 py-2 text-xs sm:col-span-2"
            />
            <input
              type="text"
              placeholder="Name (optional)"
              value={inviteName}
              onChange={(event) => setInviteName(event.target.value)}
              className="rounded-md border border-border px-3 py-2 text-xs"
            />
            <select
              value={inviteRole}
              onChange={(event) =>
                setInviteRole(event.target.value as "customer_member" | "customer_admin")
              }
              className="rounded-md border border-border bg-white px-3 py-2 text-xs"
            >
              <option value="customer_member">Member</option>
              <option value="customer_admin">Company Admin</option>
            </select>
            <button
              type="submit"
              className="inline-flex min-h-10 items-center justify-center rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep hover:bg-orange-hover sm:col-span-4 sm:w-fit"
            >
              Send invitation
            </button>
          </form>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-border bg-white">
        <div className="border-b border-border px-6 py-4">
          <h2 className="text-base font-bold text-navy">Invitations</h2>
        </div>
        <div className="divide-y divide-border text-xs">
          {invitations.length === 0 ? (
            <p className="p-6 text-muted-foreground">No invitations created yet.</p>
          ) : (
            invitations.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-4 px-6 py-3.5"
              >
                <div>
                  <strong className="text-ink">{inv.email}</strong>
                  <div className="text-muted-foreground">
                    Role: {inv.role === "customer_admin" ? "Company Admin" : "Member"} · Status:{" "}
                    {inv.status}
                  </div>
                </div>
                {canManage && inv.status === "pending" ? (
                  <button
                    type="button"
                    onClick={() => void handleRevokeInvite(inv.id)}
                    className="rounded border border-border px-3 py-1.5 font-semibold text-destructive hover:bg-red-50"
                  >
                    Revoke
                  </button>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  )
}

export function SecuritySettingsView({
  email,
  twoFactorEnabled,
  isStaff,
}: {
  readonly email: string
  readonly twoFactorEnabled: boolean
  readonly isStaff: boolean
}) {
  const router = useRouter()
  const [disablePassword, setDisablePassword] = useState("")
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState("")
  const [deleteReason, setDeleteReason] = useState("")
  const [deletePassword, setDeletePassword] = useState("")
  const [deleteTotpCode, setDeleteTotpCode] = useState("")
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleDisableTwoFactor(event: FormEvent) {
    event.preventDefault()
    setStatus(null)
    setError(null)
    const response = await authClient.twoFactor.disable({
      password: disablePassword,
    })
    if (response.error) {
      setError(response.error.message ?? "Unable to disable two-factor authentication.")
      return
    }
    setDisablePassword("")
    setStatus("Two-factor authentication disabled.")
    router.refresh()
  }

  async function handleDeleteAccount(event: FormEvent) {
    event.preventDefault()
    setStatus(null)
    setError(null)
    try {
      await webApiFetch("/me/deletion-requests", {
        method: "POST",
        body: JSON.stringify({
          source: "web_settings",
          confirmEmail: confirmDeleteEmail.trim(),
          reason: deleteReason.trim() || null,
          ...(deletePassword ? { currentPassword: deletePassword } : {}),
          ...(deleteTotpCode.trim() ? { totpCode: deleteTotpCode.trim() } : {}),
        }),
      })
      await authClient.signOut().catch(() => undefined)
      router.push("/")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to delete account.")
    }
  }

  return (
    <div className="space-y-6">
      {status ? (
        <p
          role="status"
          className="rounded-md bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900"
        >
          {status}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-4 py-2.5 text-xs font-semibold text-destructive"
        >
          {error}
        </p>
      ) : null}

      <section className="rounded-xl border border-border bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-navy">Two-factor authentication (TOTP)</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Current status: <strong>{twoFactorEnabled ? "Enabled" : "Not enrolled"}</strong>.
              {isStaff ? " Mandatory on all staff sessions." : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {twoFactorEnabled ? (
              <Link
                href="/recovery-codes"
                className="inline-flex min-h-10 items-center rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
              >
                Manage backup recovery codes
              </Link>
            ) : (
              <Link
                href="/two-factor-setup"
                className="inline-flex min-h-10 items-center rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep"
              >
                Enable authenticator 2FA
              </Link>
            )}
          </div>
        </div>

        {twoFactorEnabled && !isStaff ? (
          <form
            onSubmit={(event) => void handleDisableTwoFactor(event)}
            className="mt-5 flex flex-wrap items-end gap-3 border-t border-border pt-4"
          >
            <label className="text-ink text-xs font-bold">
              Confirm password to disable 2FA
              <input
                type="password"
                required
                value={disablePassword}
                onChange={(event) => setDisablePassword(event.target.value)}
                className="mt-1 block rounded-md border border-border px-3 py-2 text-xs font-normal"
              />
            </label>
            <button
              type="submit"
              className="min-h-9 rounded-md border border-border px-3 py-2 text-xs font-bold text-destructive hover:bg-red-50"
            >
              Disable 2FA
            </button>
          </form>
        ) : null}
      </section>

      <section className="rounded-xl border border-red-200 bg-white p-6">
        <div className="flex items-center gap-2 text-base font-bold text-destructive">
          <Trash2 className="size-4" aria-hidden="true" />
          <span>Delete personal account</span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Deleting your personal account revokes all sessions and anonymizes your identity. Company
          audit logs and organizational records remain retained under company ownership. If you are
          the sole administrator of an active company, transfer administrator ownership first.
        </p>

        <form
          onSubmit={(event) => void handleDeleteAccount(event)}
          className="mt-4 max-w-md space-y-3"
        >
          <label className="text-ink block text-xs font-bold">
            Type <code>{email}</code> to confirm
            <input
              type="email"
              required
              value={confirmDeleteEmail}
              onChange={(event) => setConfirmDeleteEmail(event.target.value)}
              placeholder={email}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Current password (if password account)
            <input
              type="password"
              value={deletePassword}
              onChange={(event) => setDeletePassword(event.target.value)}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Or 6-digit authenticator code (if 2FA enabled)
            <input
              type="text"
              inputMode="numeric"
              value={deleteTotpCode}
              onChange={(event) => setDeleteTotpCode(event.target.value)}
              placeholder="123456"
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
            />
          </label>
          <label className="text-ink block text-xs font-bold">
            Reason (optional)
            <input
              type="text"
              value={deleteReason}
              onChange={(event) => setDeleteReason(event.target.value)}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
            />
          </label>
          <button
            type="submit"
            className="min-h-10 rounded-md bg-destructive px-4 py-2 text-xs font-bold text-white"
          >
            Delete account
          </button>
        </form>
      </section>
    </div>
  )
}

export function PreferencesSettingsForm({
  initialPreferences,
}: {
  readonly initialPreferences: UserPreferencesDetail
}) {
  const router = useRouter()
  const [shipmentUpdatesEmail, setShipmentUpdatesEmail] = useState(
    initialPreferences.shipmentUpdatesEmail,
  )
  const [billingUpdatesEmail, setBillingUpdatesEmail] = useState(
    initialPreferences.billingUpdatesEmail,
  )
  const [marketingOptIn, setMarketingOptIn] = useState(initialPreferences.marketingOptIn)
  const [timezone, setTimezone] = useState(initialPreferences.timezone)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    setStatus(null)
    setError(null)
    try {
      await webApiFetch("/me/preferences", {
        method: "PATCH",
        body: JSON.stringify({
          shipmentUpdatesEmail,
          billingUpdatesEmail,
          marketingOptIn,
          timezone: timezone.trim() || "UTC",
        }),
      })
      setStatus("Notification preferences saved.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update preferences.")
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSave(event)}
      className="space-y-4 rounded-xl border border-border bg-white p-6"
    >
      <label className="text-ink flex items-center gap-3 text-sm font-medium">
        <input
          type="checkbox"
          checked={shipmentUpdatesEmail}
          onChange={(event) => setShipmentUpdatesEmail(event.target.checked)}
          className="size-4"
        />
        <span>Receive shipment status and handoff email notifications</span>
      </label>
      <label className="text-ink flex items-center gap-3 text-sm font-medium">
        <input
          type="checkbox"
          checked={billingUpdatesEmail}
          onChange={(event) => setBillingUpdatesEmail(event.target.checked)}
          className="size-4"
        />
        <span>Receive billing, invoice, and settlement notifications</span>
      </label>
      <label className="text-ink flex items-center gap-3 text-sm font-medium">
        <input
          type="checkbox"
          checked={marketingOptIn}
          onChange={(event) => setMarketingOptIn(event.target.checked)}
          className="size-4"
        />
        <span>Receive ShipSwift product and route announcements</span>
      </label>

      <label className="text-ink block max-w-xs text-xs font-bold">
        Preferred timezone
        <input
          type="text"
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
          placeholder="UTC"
          className="mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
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

      <button
        type="submit"
        className="min-h-11 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
      >
        Save preferences
      </button>
    </form>
  )
}

export function BillingSettingsForm({
  profile,
  canEdit,
}: {
  readonly profile: BillingProfileDetail
  readonly canEdit: boolean
}) {
  const router = useRouter()
  const [billingName, setBillingName] = useState(profile.billingName)
  const [billingEmail, setBillingEmail] = useState(profile.billingEmail)
  const [taxId, setTaxId] = useState(profile.taxId ?? "")
  const [addressLine1, setAddressLine1] = useState(profile.addressLine1 ?? "")
  const [city, setCity] = useState(profile.city ?? "")
  const [country, setCountry] = useState(profile.country)
  const [currency, setCurrency] = useState(profile.currency)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    setStatus(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${profile.companyId}/billing-settings`, {
        method: "PATCH",
        body: JSON.stringify({
          billingName: billingName.trim(),
          billingEmail: billingEmail.trim(),
          taxId: taxId.trim() || null,
          addressLine1: addressLine1.trim() || null,
          city: city.trim() || null,
          country: country.trim(),
          currency: currency.trim().toUpperCase(),
        }),
      })
      setStatus("Billing identity updated.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to save billing settings.")
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSave(event)}
      className="space-y-4 rounded-xl border border-border bg-white p-6"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-ink block text-xs font-bold">
          Billing legal name
          <input
            disabled={!canEdit}
            required
            value={billingName}
            onChange={(event) => setBillingName(event.target.value)}
            className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="text-ink block text-xs font-bold">
          Billing email
          <input
            disabled={!canEdit}
            type="email"
            required
            value={billingEmail}
            onChange={(event) => setBillingEmail(event.target.value)}
            className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="text-ink block text-xs font-bold">
          Tax / VAT registration ID
          <input
            disabled={!canEdit}
            value={taxId}
            onChange={(event) => setTaxId(event.target.value)}
            className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="text-ink block text-xs font-bold">
          Billing currency (ISO 4217)
          <input
            disabled={!canEdit}
            maxLength={3}
            minLength={3}
            required
            value={currency}
            onChange={(event) => setCurrency(event.target.value)}
            className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm font-normal uppercase"
          />
        </label>
        <label className="text-ink block text-xs font-bold">
          Country
          <input
            disabled={!canEdit}
            required
            value={country}
            onChange={(event) => setCountry(event.target.value)}
            className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="text-ink block text-xs font-bold">
          City
          <input
            disabled={!canEdit}
            value={city}
            onChange={(event) => setCity(event.target.value)}
            className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
          />
        </label>
      </div>
      <label className="text-ink block text-xs font-bold">
        Billing address
        <input
          disabled={!canEdit}
          value={addressLine1}
          onChange={(event) => setAddressLine1(event.target.value)}
          className="disabled:bg-surface mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm font-normal"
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

      {canEdit ? (
        <button
          type="submit"
          className="min-h-11 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
        >
          Save billing settings
        </button>
      ) : null}
    </form>
  )
}
