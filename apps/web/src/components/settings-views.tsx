"use client"

import { zodResolver } from "@hookform/resolvers/zod"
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
import { useState } from "react"
import { useForm } from "react-hook-form"
import { z } from "zod"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { FormCheckboxField, FormSelectField, FormTextField } from "@/components/ui/form-field"
import { Select } from "@/components/ui/select"
import { SERVICE_MODES } from "@/contracts/common"
import {
  createInvitationSchema,
  updateBillingSettingsSchema,
  updateCompanySchema,
} from "@/contracts/companies"
import { updatePreferencesSchema } from "@/contracts/identity"
import { authClient } from "@/lib/auth-client"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  BillingProfileDetail,
  CompanyDetail,
  CompanyMemberDetail,
  InvitationDetail,
  UserPreferencesDetail,
} from "@/server/modules/identity/application/ports"

const SERVICE_OPTIONS = SERVICE_MODES.map((mode) => ({ value: mode, label: mode }))

const INVITE_ROLE_OPTIONS = [
  { value: "customer_member", label: "Member" },
  { value: "customer_admin", label: "Company Admin" },
] as const

const reauthFormSchema = z.object({
  currentPassword: z.string(),
  totpCode: z.string(),
})

const disableTwoFactorSchema = z.object({
  password: z.string(),
})

const closeCompanyFormSchema = z.object({
  currentPassword: z.string(),
  totpCode: z.string(),
  reason: z.string(),
})

const deleteAccountFormSchema = z.object({
  confirmEmail: z.string().trim().email("Enter your account email to confirm."),
  currentPassword: z.string(),
  totpCode: z.string(),
  reason: z.string(),
})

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
    <div className="flex flex-col gap-6">
      {portal === "admin" ? (
        <Card>
          <CardContent className="px-5 py-1">
            <div className="text-xs font-bold tracking-wider text-orange-text uppercase">
              Staff access · {staffRole}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Use Customers and Activity & Inquiries in the navigation bar for assigned operational
              queues and audit trails.
            </p>
          </CardContent>
        </Card>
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
              <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg bg-surface text-navy group-hover:bg-orange group-hover:text-navy-deep">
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
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const form = useForm<
    z.input<typeof updateCompanySchema>,
    unknown,
    z.output<typeof updateCompanySchema>
  >({
    resolver: zodResolver(updateCompanySchema),
    defaultValues: {
      name: company.name,
      legalName: company.legalName ?? "",
      country: company.country,
      city: company.city ?? "",
      addressLine1: company.addressLine1 ?? "",
      primaryEmail: company.primaryEmail ?? "",
      phone: company.phone ?? "",
      defaultService: (SERVICE_MODES as readonly string[]).includes(company.defaultService)
        ? (company.defaultService as (typeof SERVICE_MODES)[number])
        : "Ocean freight",
      defaultLane: company.defaultLane ?? "",
    },
  })

  async function handleSave(values: z.output<typeof updateCompanySchema>) {
    setStatus(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${company.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          ...values,
          legalName: values.legalName || null,
          city: values.city || null,
          addressLine1: values.addressLine1 || null,
          primaryEmail: values.primaryEmail || null,
          phone: values.phone || null,
          defaultLane: values.defaultLane || null,
        }),
      })
      setStatus("Company details saved.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update company settings.")
    }
  }

  async function handleLeaveCompany() {
    setStatus(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${company.id}/leave`, { method: "POST" })
      if (portal === "admin") {
        router.push("/admin/settings")
      } else {
        const me = await webApiFetch<{ readonly memberships: readonly unknown[] }>("/me").catch(
          () => null,
        )
        router.push(me && me.memberships.length > 0 ? "/client/dashboard" : "/onboarding")
      }
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to leave company.")
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="p-6">
          <form onSubmit={form.handleSubmit(handleSave)} className="flex flex-col gap-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormTextField
                control={form.control}
                name="name"
                label="Company name"
                disabled={!canEdit}
              />
              <FormTextField
                control={form.control}
                name="legalName"
                label="Legal name"
                disabled={!canEdit}
              />
              <FormTextField
                control={form.control}
                name="country"
                label="Country"
                disabled={!canEdit}
              />
              <FormTextField control={form.control} name="city" label="City" disabled={!canEdit} />
            </div>

            <FormTextField
              control={form.control}
              name="addressLine1"
              label="Street address"
              disabled={!canEdit}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <FormTextField
                control={form.control}
                name="primaryEmail"
                type="email"
                label="Primary email"
                disabled={!canEdit}
              />
              <FormTextField
                control={form.control}
                name="phone"
                label="Phone"
                disabled={!canEdit}
              />
              <FormSelectField
                control={form.control}
                name="defaultService"
                label="Preferred service"
                disabled={!canEdit}
                options={SERVICE_OPTIONS}
              />
              <FormTextField
                control={form.control}
                name="defaultLane"
                label="Primary lane"
                disabled={!canEdit}
              />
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
              <Button
                type="submit"
                disabled={form.formState.isSubmitting}
                className="min-h-11 w-fit rounded-md px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
              >
                {form.formState.isSubmitting ? "Saving..." : "Save company changes"}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                Only company administrators can edit company details.
              </p>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <h2 className="text-sm font-bold text-navy">Leave this company</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Sole administrators must transfer administrator ownership in Team settings before
              leaving.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleLeaveCompany()}
            className="min-h-10 rounded-md px-4 text-xs font-bold text-destructive hover:bg-red-50"
          >
            Leave company
          </Button>
        </CardContent>
      </Card>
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
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [transferTarget, setTransferTarget] = useState<CompanyMemberDetail | null>(null)

  const inviteForm = useForm<
    z.input<typeof createInvitationSchema>,
    unknown,
    z.output<typeof createInvitationSchema>
  >({
    resolver: zodResolver(createInvitationSchema),
    defaultValues: {
      email: "",
      name: "",
      role: "customer_member",
    },
  })

  const transferForm = useForm<z.infer<typeof reauthFormSchema>>({
    resolver: zodResolver(reauthFormSchema),
    defaultValues: { currentPassword: "", totpCode: "" },
  })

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

  async function handleTransferAdmin(values: z.infer<typeof reauthFormSchema>) {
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
            ...(values.currentPassword ? { currentPassword: values.currentPassword } : {}),
            ...(values.totpCode.trim() ? { totpCode: values.totpCode.trim() } : {}),
          }),
        },
      )
      setMembers(updated)
      setTransferTarget(null)
      transferForm.reset()
      setFeedback("Administrator role transferred cleanly.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to transfer administrator role.")
    }
  }

  async function handleInvite(values: z.output<typeof createInvitationSchema>) {
    setFeedback(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${companyId}/invitations`, {
        method: "POST",
        body: JSON.stringify({
          email: values.email.trim(),
          name: values.name?.trim() || null,
          role: values.role,
        }),
      })
      inviteForm.reset({ email: "", name: "", role: values.role })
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
    <div className="flex flex-col gap-6">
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

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle as="h2" className="text-base font-bold text-navy">
            Active team members
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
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
                        <div className="font-bold text-ink">{member.name}</div>
                        <div className="text-muted-foreground">{member.email}</div>
                      </td>
                      <td className="px-6 py-3">
                        {canManage ? (
                          <Select
                            aria-label={`Role for ${member.email}`}
                            value={member.role}
                            onChange={(event) =>
                              void handleRoleChange(
                                member.id,
                                event.target.value as "customer_admin" | "customer_member",
                              )
                            }
                            className="w-auto px-2 py-1 text-xs"
                          >
                            <option value="customer_admin">Company Admin</option>
                            <option value="customer_member">Member</option>
                          </Select>
                        ) : (
                          <span>
                            {member.role === "customer_admin" ? "Company Admin" : "Member"}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3">{member.twoFactorEnabled ? "Enabled" : "Off"}</td>
                      <td className="px-6 py-3 text-right">
                        {canManage && !isSelf ? (
                          <div className="inline-flex gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => {
                                setFeedback(null)
                                setError(null)
                                setTransferTarget(member)
                              }}
                              className="font-semibold text-navy"
                            >
                              Transfer admin
                            </Button>
                            <Button
                              type="button"
                              variant="destructive"
                              size="xs"
                              onClick={() => void handleRemoveMember(member.id)}
                              className="font-semibold"
                            >
                              Remove
                            </Button>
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
              onSubmit={transferForm.handleSubmit(handleTransferAdmin)}
              className="border-t border-border bg-surface/60 p-6"
              noValidate
            >
              <h3 className="text-sm font-bold text-navy">
                Confirm administrator transfer to {transferTarget.name} ({transferTarget.email})
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Verify your identity with your current password or 6-digit authenticator code before
                transferring company administrator ownership.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <FormTextField
                  control={transferForm.control}
                  name="currentPassword"
                  type="password"
                  label="Current password"
                />
                <FormTextField
                  control={transferForm.control}
                  name="totpCode"
                  label="Or 6-digit authenticator code"
                  inputMode="numeric"
                  placeholder="123456"
                />
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  type="submit"
                  variant="navy"
                  disabled={transferForm.formState.isSubmitting}
                  className="min-h-9 rounded-md px-4 text-xs font-bold"
                >
                  Confirm admin transfer
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setTransferTarget(null)
                    transferForm.reset()
                  }}
                  className="min-h-9 rounded-md px-4 text-xs font-semibold text-navy"
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
        </CardContent>
      </Card>

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-base font-bold text-navy">
              Invite a teammate
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={inviteForm.handleSubmit(handleInvite)}
              className="grid gap-3 sm:grid-cols-4 sm:items-end"
              noValidate
            >
              <FormTextField
                control={inviteForm.control}
                name="email"
                type="email"
                label="Teammate email"
                srOnlyLabel
                containerClassName="sm:col-span-2"
                placeholder="teammate@company.com"
                className="text-xs"
              />
              <FormTextField
                control={inviteForm.control}
                name="name"
                label="Teammate name (optional)"
                srOnlyLabel
                placeholder="Name (optional)"
                className="text-xs"
              />
              <FormSelectField
                control={inviteForm.control}
                name="role"
                label="Member role"
                srOnlyLabel
                options={INVITE_ROLE_OPTIONS}
              />
              <Button
                type="submit"
                disabled={inviteForm.formState.isSubmitting}
                className="min-h-10 rounded-md px-4 text-xs font-bold text-navy-deep hover:bg-orange-hover sm:col-span-4 sm:w-fit"
              >
                Send invitation
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle as="h2" className="text-base font-bold text-navy">
            Invitations
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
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
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void handleRevokeInvite(inv.id)}
                      className="font-semibold text-destructive hover:bg-red-50"
                    >
                      Revoke
                    </Button>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export function SecuritySettingsView({
  email,
  twoFactorEnabled,
  isStaff,
  activeCompany,
}: {
  readonly email: string
  readonly twoFactorEnabled: boolean
  readonly isStaff: boolean
  readonly activeCompany?: {
    readonly id: string
    readonly name: string
    readonly isAdmin: boolean
  } | null
}) {
  const router = useRouter()
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const disableForm = useForm<z.infer<typeof disableTwoFactorSchema>>({
    resolver: zodResolver(disableTwoFactorSchema),
    defaultValues: { password: "" },
  })

  const closeForm = useForm<z.infer<typeof closeCompanyFormSchema>>({
    resolver: zodResolver(closeCompanyFormSchema),
    defaultValues: { currentPassword: "", totpCode: "", reason: "" },
  })

  const deleteForm = useForm<z.infer<typeof deleteAccountFormSchema>>({
    resolver: zodResolver(deleteAccountFormSchema),
    defaultValues: { confirmEmail: "", currentPassword: "", totpCode: "", reason: "" },
  })

  async function handleRevokeOtherSessions() {
    setStatus(null)
    setError(null)
    const response = await authClient.revokeOtherSessions()
    if (response.error) {
      setError(response.error.message ?? "Unable to revoke other active sessions.")
      return
    }
    setStatus("All other active sessions on other browsers and devices were signed out.")
  }

  async function handleDisableTwoFactor(values: z.infer<typeof disableTwoFactorSchema>) {
    setStatus(null)
    setError(null)
    const response = await authClient.twoFactor.disable({
      password: values.password || undefined,
    })
    if (response.error) {
      setError(response.error.message ?? "Unable to disable two-factor authentication.")
      return
    }
    disableForm.reset()
    setStatus("Two-factor authentication disabled.")
    router.refresh()
  }

  async function handleCloseCompany(values: z.infer<typeof closeCompanyFormSchema>) {
    if (!activeCompany) {
      return
    }
    setStatus(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${activeCompany.id}/close`, {
        method: "POST",
        body: JSON.stringify({
          reason: values.reason.trim() || null,
          ...(values.currentPassword ? { currentPassword: values.currentPassword } : {}),
          ...(values.totpCode.trim() ? { totpCode: values.totpCode.trim() } : {}),
        }),
      })
      closeForm.reset()
      setStatus(
        `${activeCompany.name} was closed. You can now delete your personal account or switch workspaces.`,
      )
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to close company.")
    }
  }

  async function handleDeleteAccount(values: z.infer<typeof deleteAccountFormSchema>) {
    setStatus(null)
    setError(null)
    try {
      await webApiFetch("/me/deletion-requests", {
        method: "POST",
        body: JSON.stringify({
          source: "web_settings",
          confirmEmail: values.confirmEmail.trim(),
          reason: values.reason.trim() || null,
          ...(values.currentPassword ? { currentPassword: values.currentPassword } : {}),
          ...(values.totpCode.trim() ? { totpCode: values.totpCode.trim() } : {}),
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
    <div className="flex flex-col gap-6">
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

      <Card>
        <CardContent className="p-6">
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
              onSubmit={disableForm.handleSubmit(handleDisableTwoFactor)}
              className="mt-5 flex flex-wrap items-end gap-3 border-t border-border pt-4"
              noValidate
            >
              <FormTextField
                control={disableForm.control}
                name="password"
                type="password"
                label="Confirm password (leave blank for social-only accounts)"
              />
              <Button
                type="submit"
                variant="outline"
                disabled={disableForm.formState.isSubmitting}
                className="min-h-9 rounded-md px-3 text-xs font-bold text-destructive hover:bg-red-50"
              >
                Disable 2FA
              </Button>
            </form>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <h2 className="text-base font-bold text-navy">Active sessions & devices</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Keep this current browser signed in while revoking sessions on all other browsers and
              mobile devices.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleRevokeOtherSessions()}
            className="min-h-10 rounded-md px-4 text-xs font-bold text-navy"
          >
            Sign out all other devices
          </Button>
        </CardContent>
      </Card>

      {activeCompany?.isAdmin ? (
        <section className="rounded-xl border border-amber-200 bg-white p-6">
          <h2 className="text-base font-bold text-navy">
            Close company workspace ({activeCompany.name})
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Sole administrators with no active teammates or open shipments can close the company
            before deleting a personal account. Need assisted handoff or closure while shipments are
            open?{" "}
            <Link href="/contact" className="font-bold text-orange-text underline">
              Request operations support
            </Link>
            .
          </p>
          <form
            onSubmit={closeForm.handleSubmit(handleCloseCompany)}
            className="mt-4 flex max-w-md flex-col gap-3"
            noValidate
          >
            <FormTextField
              control={closeForm.control}
              name="currentPassword"
              type="password"
              label="Current password (if password account)"
            />
            <FormTextField
              control={closeForm.control}
              name="totpCode"
              label="Or 6-digit authenticator code (if 2FA enabled)"
              inputMode="numeric"
              placeholder="123456"
            />
            <FormTextField
              control={closeForm.control}
              name="reason"
              label="Closure reason (optional)"
            />
            <Button
              type="submit"
              variant="outline"
              disabled={closeForm.formState.isSubmitting}
              className="min-h-10 w-fit rounded-md border-amber-400 bg-amber-50 px-4 text-xs font-bold text-amber-950 hover:bg-amber-100"
            >
              Close company workspace
            </Button>
          </form>
        </section>
      ) : null}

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
          onSubmit={deleteForm.handleSubmit(handleDeleteAccount)}
          className="mt-4 flex max-w-md flex-col gap-3"
          noValidate
        >
          <FormTextField
            control={deleteForm.control}
            name="confirmEmail"
            type="email"
            label={`Type ${email} to confirm`}
            placeholder={email}
          />
          <FormTextField
            control={deleteForm.control}
            name="currentPassword"
            type="password"
            label="Current password (if password account)"
          />
          <FormTextField
            control={deleteForm.control}
            name="totpCode"
            label="Or 6-digit authenticator code (if 2FA enabled)"
            inputMode="numeric"
            placeholder="123456"
          />
          <FormTextField control={deleteForm.control} name="reason" label="Reason (optional)" />
          <Button
            type="submit"
            disabled={deleteForm.formState.isSubmitting}
            className="min-h-10 w-fit rounded-md bg-destructive px-4 text-xs font-bold text-white hover:bg-destructive/90"
          >
            Delete account
          </Button>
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
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const form = useForm<
    z.input<typeof updatePreferencesSchema>,
    unknown,
    z.output<typeof updatePreferencesSchema>
  >({
    resolver: zodResolver(updatePreferencesSchema),
    defaultValues: {
      shipmentUpdatesEmail: initialPreferences.shipmentUpdatesEmail,
      billingUpdatesEmail: initialPreferences.billingUpdatesEmail,
      marketingOptIn: initialPreferences.marketingOptIn,
      timezone: initialPreferences.timezone,
    },
  })

  async function handleSave(values: z.output<typeof updatePreferencesSchema>) {
    setStatus(null)
    setError(null)
    try {
      await webApiFetch("/me/preferences", {
        method: "PATCH",
        body: JSON.stringify({
          shipmentUpdatesEmail: values.shipmentUpdatesEmail,
          billingUpdatesEmail: values.billingUpdatesEmail,
          marketingOptIn: values.marketingOptIn,
          timezone: values.timezone?.trim() || "UTC",
        }),
      })
      setStatus("Notification preferences saved.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to update preferences.")
    }
  }

  return (
    <Card>
      <CardContent className="p-6">
        <form onSubmit={form.handleSubmit(handleSave)} className="flex flex-col gap-4" noValidate>
          <FormCheckboxField
            control={form.control}
            name="shipmentUpdatesEmail"
            label="Receive shipment status and handoff email notifications"
          />
          <FormCheckboxField
            control={form.control}
            name="billingUpdatesEmail"
            label="Receive billing, invoice, and settlement notifications"
          />
          <FormCheckboxField
            control={form.control}
            name="marketingOptIn"
            label="Receive ShipSwift product and route announcements"
          />

          <FormTextField
            control={form.control}
            name="timezone"
            label="Preferred timezone"
            placeholder="UTC"
            containerClassName="max-w-xs"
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

          <Button
            type="submit"
            disabled={form.formState.isSubmitting}
            className="min-h-11 w-fit rounded-md px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
          >
            Save preferences
          </Button>
        </form>
      </CardContent>
    </Card>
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
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const form = useForm<
    z.input<typeof updateBillingSettingsSchema>,
    unknown,
    z.output<typeof updateBillingSettingsSchema>
  >({
    resolver: zodResolver(updateBillingSettingsSchema),
    defaultValues: {
      billingName: profile.billingName,
      billingEmail: profile.billingEmail,
      taxId: profile.taxId ?? "",
      addressLine1: profile.addressLine1 ?? "",
      city: profile.city ?? "",
      country: profile.country,
      currency: profile.currency,
    },
  })

  async function handleSave(values: z.output<typeof updateBillingSettingsSchema>) {
    setStatus(null)
    setError(null)
    try {
      await webApiFetch(`/companies/${profile.companyId}/billing-settings`, {
        method: "PATCH",
        body: JSON.stringify({
          ...values,
          taxId: values.taxId || null,
          addressLine1: values.addressLine1 || null,
          city: values.city || null,
        }),
      })
      setStatus("Billing identity updated.")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to save billing settings.")
    }
  }

  return (
    <Card>
      <CardContent className="p-6">
        <form onSubmit={form.handleSubmit(handleSave)} className="flex flex-col gap-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormTextField
              control={form.control}
              name="billingName"
              label="Billing legal name"
              disabled={!canEdit}
            />
            <FormTextField
              control={form.control}
              name="billingEmail"
              type="email"
              label="Billing email"
              disabled={!canEdit}
            />
            <FormTextField
              control={form.control}
              name="taxId"
              label="Tax / VAT registration ID"
              disabled={!canEdit}
            />
            <FormTextField
              control={form.control}
              name="currency"
              label="Billing currency (ISO 4217)"
              maxLength={3}
              disabled={!canEdit}
              className="uppercase"
            />
            <FormTextField
              control={form.control}
              name="country"
              label="Country"
              disabled={!canEdit}
            />
            <FormTextField control={form.control} name="city" label="City" disabled={!canEdit} />
          </div>
          <FormTextField
            control={form.control}
            name="addressLine1"
            label="Billing address"
            disabled={!canEdit}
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

          {canEdit ? (
            <Button
              type="submit"
              disabled={form.formState.isSubmitting}
              className="min-h-11 w-fit rounded-md px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              Save billing settings
            </Button>
          ) : null}
        </form>
      </CardContent>
    </Card>
  )
}
