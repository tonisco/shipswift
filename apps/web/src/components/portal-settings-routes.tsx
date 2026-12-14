import Link from "next/link"
import { redirect } from "next/navigation"

import { formatMinorAmount } from "@/contracts/money"
import { getDocumentsAndBillingDashboardSummaryForActor } from "@/server/composition/billing"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { createIdentityRepo } from "@/server/composition/identity"
import { createQuotesRepo } from "@/server/composition/quotes"
import {
  getFulfilmentOverviewForActor,
  listExceptionsForStaff,
} from "@/server/modules/fulfilment/application/use-cases"
import {
  getCompanyBillingSettings,
  getCompanyDetails,
  getMeContext,
  listCompanyInvitations,
  listCompanyMembers,
} from "@/server/modules/identity/application/use-cases"
import { findActiveMembership } from "@/server/modules/identity/domain/access"
import { getDashboardForActor } from "@/server/modules/quotes/application/use-cases"

import { AdminExceptionsQueueView } from "./fulfilment-ops-views"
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

function formatMinorCurrency(currency: string, minor: number): string {
  return formatMinorAmount(currency, minor)
}

export function PortalDashboardPage({ portal }: { readonly portal: "client" | "admin" }) {
  const base = `/${portal}`
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`${base}/dashboard`}
      title={portal === "admin" ? "Operations workspace" : "Business workspace"}
      subtitle={
        portal === "admin"
          ? "Assigned customer quotes, commercial offers, bookings awaiting carrier confirmation, and inquiries."
          : "Active freight quote requests, issued offers, booking requests, and workspace controls."
      }
      render={async (actor) => {
        const fulfilmentRepo = createFulfilmentRepo()
        const [summary, fulfilment, documentsAndBillingSummary, exceptionsPage] = await Promise.all(
          [
            getDashboardForActor(createQuotesRepo(), actor),
            getFulfilmentOverviewForActor(fulfilmentRepo, actor),
            getDocumentsAndBillingDashboardSummaryForActor(actor),
            portal === "admin" && actor.staffRole === "operations"
              ? listExceptionsForStaff(fulfilmentRepo, actor, { limit: 10 })
              : Promise.resolve({ items: [], nextCursor: null }),
          ],
        )

        return (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-border bg-white p-5">
                <p className="text-xs font-semibold text-muted-foreground">Total quotes</p>
                <p className="mt-1 text-2xl font-bold text-navy">{summary.metrics.totalQuotes}</p>
              </div>
              <div className="rounded-xl border border-border bg-white p-5">
                <p className="text-xs font-semibold text-muted-foreground">
                  Bookings awaiting confirmation
                </p>
                <p className="mt-1 text-2xl font-bold text-navy">
                  {summary.metrics.bookingsAwaitingConfirmation}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-white p-5">
                <p className="text-xs font-semibold text-muted-foreground">Active shipments</p>
                <p className="mt-1 text-2xl font-bold text-navy">{fulfilment.activeShipments}</p>
              </div>
              <div className="rounded-xl border border-border bg-white p-5">
                <p className="text-xs font-semibold text-muted-foreground">Open pickups</p>
                <p className="mt-1 text-2xl font-bold text-navy">{fulfilment.openPickups}</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Link
                href={`${base}/documents`}
                className="rounded-xl border border-border bg-white p-5 transition-colors hover:bg-slate-50"
              >
                <p className="text-xs font-semibold text-muted-foreground">
                  Documents awaiting review
                </p>
                <p className="mt-1 text-2xl font-bold text-navy">
                  {documentsAndBillingSummary.documentsAwaitingReview}
                </p>
              </Link>
              <Link
                href={`${base}/invoices`}
                className="rounded-xl border border-border bg-white p-5 transition-colors hover:bg-slate-50"
              >
                <p className="text-xs font-semibold text-muted-foreground">Open invoices</p>
                <p className="mt-1 text-2xl font-bold text-navy">
                  {documentsAndBillingSummary.openInvoices}
                </p>
                {documentsAndBillingSummary.outstandingByCurrency.length > 0 ? (
                  <p className="mt-1 text-xs font-medium text-muted-foreground">
                    {documentsAndBillingSummary.outstandingByCurrency
                      .map((item) => formatMinorCurrency(item.currency, item.outstandingMinor))
                      .join(" · ")}
                  </p>
                ) : null}
                {documentsAndBillingSummary.pendingPayments > 0 ? (
                  <p className="mt-1 text-xs font-medium text-amber-800">
                    {documentsAndBillingSummary.pendingPayments} pending online payment(s)
                  </p>
                ) : null}
              </Link>
              <Link
                href={`${base}/refunds`}
                className="rounded-xl border border-border bg-white p-5 transition-colors hover:bg-slate-50"
              >
                <p className="text-xs font-semibold text-muted-foreground">Open refunds</p>
                <p className="mt-1 text-2xl font-bold text-navy">
                  {documentsAndBillingSummary.openRefunds}
                </p>
                <p className="mt-1 text-xs font-medium text-muted-foreground">
                  {documentsAndBillingSummary.openClaims} open claim(s)
                </p>
              </Link>
              <Link
                href={`${base}/support`}
                className="rounded-xl border border-border bg-white p-5 transition-colors hover:bg-slate-50"
              >
                <p className="text-xs font-semibold text-muted-foreground">Open support tickets</p>
                <p className="mt-1 text-2xl font-bold text-navy">
                  {documentsAndBillingSummary.openTickets}
                </p>
              </Link>
            </div>

            {portal === "admin" ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-white p-5">
                  <p className="text-xs font-semibold text-muted-foreground">Open inquiries</p>
                  <p className="mt-1 text-xl font-bold text-navy">
                    {summary.metrics.openInquiries ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-white p-5">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Pending booking changes
                  </p>
                  <p className="mt-1 text-xl font-bold text-navy">
                    {fulfilment.pendingBookingChanges}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-white p-5">
                  <p className="text-xs font-semibold text-muted-foreground">Open exceptions</p>
                  <p className="mt-1 text-xl font-bold text-navy">{fulfilment.openExceptions}</p>
                </div>
              </div>
            ) : null}

            <div className="rounded-xl border border-border bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-navy">Recent shipments</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Confirmed bookings, active milestones, and destination handoffs.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`${base}/shipments`}
                    className="inline-flex min-h-10 items-center rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
                  >
                    All shipments
                  </Link>
                  <Link
                    href={`${base}/pickups`}
                    className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy"
                  >
                    Pickups
                  </Link>
                </div>
              </div>
              {fulfilment.recentShipments.length === 0 ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  No confirmed shipments yet. Accept a quote and confirm carrier booking to open a
                  shipment.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-border">
                  {fulfilment.recentShipments.map((shipment) => (
                    <Link
                      key={shipment.id}
                      href={`${base}/shipments/${shipment.id}`}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 transition-colors hover:bg-slate-50"
                    >
                      <div>
                        <div className="text-sm font-bold text-navy">
                          {shipment.reference} · {shipment.origin} → {shipment.destination}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {shipment.service}
                          {shipment.nextMilestone ? ` · Next: ${shipment.nextMilestone}` : ""}
                        </div>
                      </div>
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-navy capitalize">
                        {shipment.status.replaceAll("_", " ")}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {portal === "admin" && actor.staffRole === "operations" ? (
              <div className="space-y-3">
                <h2 className="text-base font-bold text-navy">Operations exception queue</h2>
                <AdminExceptionsQueueView
                  initialExceptions={exceptionsPage.items}
                  currentUserId={actor.userId}
                />
              </div>
            ) : null}

            <div className="rounded-xl border border-border bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-navy">Recent quotes & requests</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {summary.activeCompanyName
                      ? `Workspace scope: ${summary.activeCompanyName}`
                      : "Operations assigned customer portfolio"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`${base}/quotes`}
                    className="inline-flex min-h-10 items-center rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
                  >
                    All quotes
                  </Link>
                  {portal === "client" || actor.staffRole === "operations" ? (
                    <Link
                      href={`${base}/shipments/new`}
                      className="inline-flex min-h-10 items-center rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep"
                    >
                      New quote request
                    </Link>
                  ) : null}
                </div>
              </div>

              {summary.recentQuotes.length === 0 ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  No quote requests yet. Create a new quote request to start pricing a lane.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-border">
                  {summary.recentQuotes.map((quote) => {
                    const activeOffer =
                      quote.versions.find((v) => v.status === "issued") ??
                      quote.versions.find((v) => v.status === "accepted") ??
                      quote.versions[0]

                    return (
                      <Link
                        key={quote.id}
                        href={`${base}/quotes/${quote.id}`}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 transition-colors hover:bg-slate-50"
                      >
                        <div>
                          <div className="text-sm font-bold text-navy">
                            {quote.reference} · {quote.origin} → {quote.destination}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {quote.service}
                            {quote.companyName ? ` · ${quote.companyName}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 text-xs">
                          {activeOffer ? (
                            <span className="font-bold text-navy">
                              {formatMinorCurrency(
                                activeOffer.currency,
                                activeOffer.totalAmountMinor,
                              )}
                            </span>
                          ) : null}
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-navy capitalize">
                            {quote.status.replace("_", " ")}
                          </span>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>

            <SettingsIndexCards portal={portal} staffRole={actor.staffRole} />
          </div>
        )
      }}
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
      render={(actor) => {
        const companyId = resolveTargetCompanyId(portal, actor)
        const membership = companyId ? findActiveMembership(actor, companyId) : null
        return (
          <SecuritySettingsView
            email={actor.email}
            twoFactorEnabled={actor.twoFactorEnabled}
            isStaff={actor.staffRole !== "none"}
            activeCompany={
              membership
                ? {
                    id: membership.companyId,
                    name: membership.companyName,
                    isAdmin: membership.role === "customer_admin",
                  }
                : null
            }
          />
        )
      }}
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
