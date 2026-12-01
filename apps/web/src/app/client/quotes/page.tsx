import { redirect } from "next/navigation"
import { Suspense } from "react"

import { QuotesDirectoryView } from "@/components/quotes-views"
import { WorkspaceShell } from "@/components/workspace-shell"
import { requirePortalActor } from "@/server/auth/portal-guard"
import { createQuotesRepo } from "@/server/composition/quotes"
import { AuthorizationError } from "@/server/modules/identity/domain/errors"
import { listQuotesForActor } from "@/server/modules/quotes/application/use-cases"

async function ClientQuotesInner({
  searchParams,
}: {
  readonly searchParams: Promise<{ claim?: string }>
}) {
  const { claim } = await searchParams
  const nextPath = claim ? `/client/quotes?claim=${encodeURIComponent(claim)}` : "/client/quotes"
  const actor = await requirePortalActor({
    portal: "client",
    nextPath,
  })

  let page
  try {
    page = await listQuotesForActor(createQuotesRepo(), actor, { limit: 50 })
  } catch (error) {
    if (error instanceof AuthorizationError) {
      redirect("/access-denied")
    }
    throw error
  }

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
      title="Quotes & offers"
      subtitle="Review quote requests, claim guest quotes, inspect line-item pricing, and accept offers."
    >
      <QuotesDirectoryView
        portal="client"
        initialQuotes={page.items}
        initialNextCursor={page.nextCursor}
        claimTokenFromUrl={claim ?? null}
        canCreateRequest={true}
      />
    </WorkspaceShell>
  )
}

export default function ClientQuotesPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ claim?: string }>
}) {
  return (
    <Suspense
      fallback={
        <div className="bg-surface flex min-h-screen items-center justify-center text-sm font-medium text-muted-foreground">
          Loading quotes...
        </div>
      }
    >
      <ClientQuotesInner searchParams={searchParams} />
    </Suspense>
  )
}
