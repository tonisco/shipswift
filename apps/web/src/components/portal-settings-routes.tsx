import Link from "next/link"
import { redirect } from "next/navigation"

import { createIdentityRepo } from "@/server/composition/identity"
import {
  getCompanyBillingSettings,
  getCompanyDetails,
  getMeContext,
  listCompanyInvitations,
  listCompanyMembers,
} from "@/server/modules/identity/application/use-cases"
import { findActiveMembership } from "@/server/modules/identity/domain/access"

import { PortalPageFrame } from "./portal-page-frame"
import {
  BillingSettingsForm,
  CompanySettingsView,
  PreferencesSettingsForm,
  SecuritySettingsView,
  SettingsIndexCards,
  TeamSettingsView,
} from "./settings-views"

function resolveTargetCompanyId(
  portal: "client" | "admin",
  actor: {
    readonly activeCompanyId: string | null
    readonly memberships: readonly { readonly companyId: string }[]
  },
): string | null {
  return actor.activeCompanyId ?? actor.memberships[0]?.companyId ?? null
}

export function PortalDashboardPage({ portal }: { readonly portal: "client" | "admin" }) {
  const base = `/${portal}`
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`${base}/dashboard`}
      title={portal === "admin" ? "Operations workspace" : "Business workspace"}
      subtitle="Release 1 account access, company membership, security controls, and inquiry routing."
      render={(actor) => (
        <div className="space-y-6">
          <div className="rounded-xl border border-border bg-white p-6">
            <h2 className="text-base font-bold text-navy">Active capabilities in Release 1</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Manage company details, team invitations, authenticator two-factor security, and
              notification preferences. Operational quote pricing, booking confirmation, and invoice
              settlement workflows unlock in upcoming releases.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link
                href={`${base}/settings`}
                className="inline-flex min-h-10 items-center rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep"
              >
                Open workspace settings
              </Link>
              {portal === "admin" ? (
                <>
                  <Link
                    href="/admin/customers"
                    className="inline-flex min-h-10 items-center rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
                  >
                    Assigned customers
                  </Link>
                  <Link
                    href="/admin/activity"
                    className="inline-flex min-h-10 items-center rounded-md border border-border px-4 py-2 text-xs font-bold text-navy"
                  >
                    Inquiries & activity log
                  </Link>
                </>
              ) : null}
            </div>
          </div>

          <SettingsIndexCards portal={portal} staffRole={actor.staffRole} />
        </div>
      )}
    />
  )
}

export function PortalSettingsIndexPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/settings`}
      title="Settings"
      subtitle="Company identity, team roles, authenticator protection, preferences, and billing profile."
      render={(actor) => <SettingsIndexCards portal={portal} staffRole={actor.staffRole} />}
    />
  )
}

export function PortalCompanySettingsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/settings/company`}
      title="Company settings"
      subtitle="Manage business details, address, preferred freight mode, or leave this company."
      render={async (actor) => {
        const companyId = resolveTargetCompanyId(portal, actor)
        if (!companyId) {
          return (
            <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
              {portal === "admin" ? (
                <span>
                  This staff account does not belong to a customer company. Use{" "}
                  <Link href="/admin/customers" className="font-bold text-orange-text underline">
                    Assigned Customers
                  </Link>{" "}
                  to inspect assigned customer organizations.
                </span>
              ) : (
                <span>
                  Complete{" "}
                  <Link href="/onboarding" className="font-bold text-orange-text underline">
                    company onboarding
                  </Link>{" "}
                  to create your workspace.
                </span>
              )}
            </div>
          )
        }
        const company = await getCompanyDetails(createIdentityRepo(), actor, companyId)
        const membership = findActiveMembership(actor, companyId)
        return (
          <CompanySettingsView
            company={company}
            canEdit={membership?.role === "customer_admin"}
            portal={portal}
          />
        )
      }}
    />
  )
}

export function PortalTeamSettingsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/settings/team`}
      title="Team & invitations"
      subtitle="Invite team members by email, update roles, transfer administrator ownership, and revoke pending links."
      render={async (actor) => {
        const companyId = resolveTargetCompanyId(portal, actor)
        if (!companyId) {
          if (portal === "client") {
            redirect("/onboarding")
          }
          return (
            <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
              Select a customer organization in Assigned Customers to review company teams.
            </div>
          )
        }
        const repo = createIdentityRepo()
        const [members, invitations] = await Promise.all([
          listCompanyMembers(repo, actor, companyId),
          listCompanyInvitations(repo, actor, companyId),
        ])
        const membership = findActiveMembership(actor, companyId)
        return (
          <TeamSettingsView
            companyId={companyId}
            currentUserId={actor.userId}
            canManage={membership?.role === "customer_admin"}
            initialMembers={members}
            initialInvitations={invitations}
          />
        )
      }}
    />
  )
}

export function PortalSecuritySettingsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/settings/security`}
      title="Security & account access"
      subtitle="Manage authenticator two-factor protection, backup codes, and personal account deletion."
      render={(actor) => (
        <SecuritySettingsView
          email={actor.email}
          twoFactorEnabled={actor.twoFactorEnabled}
          isStaff={actor.staffRole !== "none"}
        />
      )}
    />
  )
}

export function PortalPreferencesSettingsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/settings/preferences`}
      title="Preferences"
      subtitle="Control notification delivery and workspace timezone preferences."
      render={async (actor) => {
        const me = await getMeContext(createIdentityRepo(), actor)
        return <PreferencesSettingsForm initialPreferences={me.preferences} />
      }}
    />
  )
}

export function PortalBillingSettingsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/settings/billing-settings`}
      title="Billing identity"
      subtitle="Company invoicing entity, billing email, currency, and tax identifiers."
      render={async (actor) => {
        const companyId = resolveTargetCompanyId(portal, actor)
        if (!companyId) {
          return (
            <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
              No active company billing profile is attached to this account.
            </div>
          )
        }
        const profile = await getCompanyBillingSettings(createIdentityRepo(), actor, companyId)
        const membership = findActiveMembership(actor, companyId)
        return (
          <BillingSettingsForm profile={profile} canEdit={membership?.role === "customer_admin"} />
        )
      }}
    />
  )
}
