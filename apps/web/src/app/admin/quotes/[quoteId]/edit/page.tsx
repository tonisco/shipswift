import { notFound, redirect } from "next/navigation"
import { Suspense } from "react"

import { QuotePricingEditorView } from "@/components/quotes-views"
import { WorkspaceShell } from "@/components/workspace-shell"
import { requirePortalActor } from "@/server/auth/portal-guard"
import { createAdminRepo } from "@/server/composition/admin"
import { createQuotesRepo } from "@/server/composition/quotes"
import { AuthorizationError, NotFoundError } from "@/server/modules/identity/domain/errors"
import {
  getConfiguredQuoteRate,
  getQuoteDetailForActor,
} from "@/server/modules/quotes/application/use-cases"

async function AdminQuoteEditorInner({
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
    nextPath: `/admin/quotes/${quoteId}/edit`,
  })

  if (actor.staffRole !== "operations") {
    redirect("/access-denied")
  }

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

  const configuredRate = quote.versions.some((v) => v.status === "draft")
    ? null
    : await getConfiguredQuoteRate(createAdminRepo(), quote)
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
      title={`Price offer · ${quote.reference}`}
      subtitle="Build itemized customer charges, internal carrier cost estimates, and offer expiry."
    >
      <QuotePricingEditorView
        configuredRate={configuredRate}
        quote={quote}
        canEditPricing={actor.staffRole === "operations"}
      />
    </WorkspaceShell>
  )
}

export default function AdminQuoteEditorPage({
  params,
}: {
  readonly params: Promise<{ quoteId: string }>
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-surface text-sm font-medium text-muted-foreground">
          Loading quote pricing editor...
        </div>
      }
    >
      <AdminQuoteEditorInner params={params} />
    </Suspense>
  )
}
