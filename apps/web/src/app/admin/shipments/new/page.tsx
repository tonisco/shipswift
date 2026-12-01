import { redirect } from "next/navigation"
import { Suspense } from "react"

import { NewQuoteRequestView } from "@/components/quotes-views"
import { WorkspaceShell } from "@/components/workspace-shell"
import { requirePortalActor } from "@/server/auth/portal-guard"
import { createIdentityRepo } from "@/server/composition/identity"
import { listCustomersForStaff } from "@/server/modules/identity/application/use-cases"
import { AuthorizationError } from "@/server/modules/identity/domain/errors"

async function AdminNewShipmentInner({
  searchParams,
}: {
  readonly searchParams: Promise<{ type?: string }>
}) {
  const { type } = await searchParams
  const actor = await requirePortalActor({
    portal: "admin",
    nextPath: "/admin/shipments/new",
  })

  if (actor.staffRole !== "operations") {
    redirect("/access-denied")
  }

  let customers
  try {
    customers = await listCustomersForStaff(createIdentityRepo(), actor)
  } catch (error) {
    if (error instanceof AuthorizationError) {
      redirect("/access-denied")
    }
    throw error
  }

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
      title="New customer quote request"
      subtitle="Submit a structured quote request on behalf of an assigned customer account."
    >
      <NewQuoteRequestView
        portal="admin"
        activeCompanyId={customers[0]?.id ?? null}
        customerOptions={customers.map((company) => ({
          companyId: company.id,
          companyName: company.name,
        }))}
        canCreate={actor.staffRole === "operations"}
        isQuoteType={type === "quote"}
      />
    </WorkspaceShell>
  )
}

export default function AdminNewShipmentPage({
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
      <AdminNewShipmentInner searchParams={searchParams} />
    </Suspense>
  )
}
