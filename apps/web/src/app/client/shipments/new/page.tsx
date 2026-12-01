import { Suspense } from "react"

import { NewQuoteRequestView } from "@/components/quotes-views"
import { WorkspaceShell } from "@/components/workspace-shell"
import { requirePortalActor } from "@/server/auth/portal-guard"

async function ClientNewShipmentInner({
  searchParams,
}: {
  readonly searchParams: Promise<{ type?: string }>
}) {
  const { type } = await searchParams
  const actor = await requirePortalActor({
    portal: "client",
    nextPath: "/client/shipments/new",
  })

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
      title="New quote request"
      subtitle="Submit route and cargo specifications directly under your active company workspace."
    >
      <NewQuoteRequestView
        portal="client"
        activeCompanyId={actor.activeCompanyId}
        customerOptions={actor.memberships.map((m) => ({
          companyId: m.companyId,
          companyName: m.companyName,
        }))}
        canCreate={actor.memberships.length > 0}
        isQuoteType={type === "quote"}
      />
    </WorkspaceShell>
  )
}

export default function ClientNewShipmentPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ type?: string }>
}) {
  return (
    <Suspense
      fallback={
        <div className="bg-surface flex min-h-screen items-center justify-center text-sm font-medium text-muted-foreground">
          Loading quote request form...
        </div>
      }
    >
      <ClientNewShipmentInner searchParams={searchParams} />
    </Suspense>
  )
}
