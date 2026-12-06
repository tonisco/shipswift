import { notFound, redirect } from "next/navigation"
import { Suspense } from "react"

import { QuoteDetailView } from "@/components/quotes-views"
import { WorkspaceShell } from "@/components/workspace-shell"
import { requirePortalActor } from "@/server/auth/portal-guard"
import { createQuotesRepo } from "@/server/composition/quotes"
import { AuthorizationError, NotFoundError } from "@/server/modules/identity/domain/errors"
import { getQuoteDetailForActor } from "@/server/modules/quotes/application/use-cases"

async function AdminQuoteDetailInner({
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
    portal: "admin",
    nextPath: `/admin/quotes/${quoteId}`,
  })

  let quote
  try {
    quote = await getQuoteDetailForActor(createQuotesRepo(), actor, quoteId)
  } catch (error) {
    if (error instanceof AuthorizationError) {
      redirect("/access-denied")
    }
    if (error instanceof NotFoundError) {
      notFound()
    }
    throw error
  }

  const canViewInternalMargins = actor.staffRole === "operations" || actor.staffRole === "finance"

  return (
    <WorkspaceShell
      portal="admin"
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
      subtitle="Review customer cargo request, carrier cost estimates, issued versions, and booking status."
    >
      <QuoteDetailView
        portal="admin"
        initialQuote={quote}
        canEditCustomerDraft={false}
        canAcceptQuote={false}
        canEditPricing={actor.staffRole === "operations"}
        canViewInternalMargins={canViewInternalMargins}
        canApproveLoss={actor.staffRole === "finance"}
        currentUserId={actor.userId}
      />
    </WorkspaceShell>
  )
}

export default function AdminQuoteDetailPage({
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
      <AdminQuoteDetailInner params={params} />
    </Suspense>
  )
}
