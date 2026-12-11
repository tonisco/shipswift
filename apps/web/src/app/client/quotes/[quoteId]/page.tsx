import { notFound, redirect } from "next/navigation"
import { Suspense } from "react"

import { QuoteDetailView } from "@/components/quotes-views"
import { WorkspaceShell } from "@/components/workspace-shell"
import { requirePortalActor } from "@/server/auth/portal-guard"
import { createBillingRepo } from "@/server/composition/billing"
import { createQuotesRepo } from "@/server/composition/quotes"
import { getActiveLossPolicyForActor } from "@/server/modules/billing/application/use-cases"
import { findActiveMembership } from "@/server/modules/identity/domain/access"
import { AuthorizationError, NotFoundError } from "@/server/modules/identity/domain/errors"
import { getQuoteDetailForActor } from "@/server/modules/quotes/application/use-cases"

async function ClientQuoteDetailInner({
  params,
}: {
  readonly params: Promise<{ quoteId: string }>
}) {
  const { quoteId } = await params
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!uuidRegex.test(quoteId)) {
    notFound()
  }

  const actor = await requirePortalActor({
    portal: "client",
    nextPath: `/client/quotes/${quoteId}`,
  })

  let quote
  let activePolicy = null
  try {
    ;[quote, activePolicy] = await Promise.all([
      getQuoteDetailForActor(createQuotesRepo(), actor, quoteId),
      getActiveLossPolicyForActor(createBillingRepo(), actor),
    ])
  } catch (error) {
    if (error instanceof AuthorizationError) {
      redirect("/access-denied")
    }
    if (error instanceof NotFoundError) {
      notFound()
    }
    throw error
  }

  const hasCustomerMembership = Boolean(
    quote.companyId && findActiveMembership(actor, quote.companyId),
  )

  return (
    <WorkspaceShell
      portal="client"
      userName={actor.name}
      userEmail={actor.email}
      staffRole={actor.staffRole}
      activeCompanyId={actor.activeCompanyId}
      memberships={actor.memberships.map((m) => ({
        companyId: m.companyId,
        companyName: m.companyName,
        role: m.role,
      }))}
      title={`Quote ${quote.reference}`}
      subtitle="Inspect lane specifications, issued pricing versions, and acceptance status."
    >
      <QuoteDetailView
        portal="client"
        initialQuote={quote}
        canEditCustomerDraft={hasCustomerMembership}
        canAcceptQuote={hasCustomerMembership}
        canEditPricing={false}
        canViewInternalMargins={false}
        lossPolicyTerms={
          activePolicy
            ? {
                companySharePercent: activePolicy.companySharePercent,
                termsSummary: activePolicy.termsSummary,
              }
            : null
        }
      />
    </WorkspaceShell>
  )
}

export default function ClientQuoteDetailPage({
  params,
}: {
  readonly params: Promise<{ quoteId: string }>
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-surface text-sm font-medium text-muted-foreground">
          Loading quote details...
        </div>
      }
    >
      <ClientQuoteDetailInner params={params} />
    </Suspense>
  )
}
