import { notFound, redirect } from "next/navigation"
import { Suspense } from "react"

import { StaffCustomerDetailEditor } from "@/components/staff-views"
import { WorkspaceShell } from "@/components/workspace-shell"
import { requirePortalActor } from "@/server/auth/portal-guard"
import { createIdentityRepo } from "@/server/composition/identity"
import { getCustomerDetailForStaff } from "@/server/modules/identity/application/use-cases"
import { AuthorizationError, NotFoundError } from "@/server/modules/identity/domain/errors"

async function AdminCustomerDetailInner({
  params,
}: {
  readonly params: Promise<{ companyId: string }>
}) {
  const { companyId } = await params
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!uuidRegex.test(companyId)) {
    notFound()
  }

  const actor = await requirePortalActor({
    portal: "admin",
    nextPath: `/admin/customers/${companyId}`,
  })

  let detail
  try {
    detail = await getCustomerDetailForStaff(createIdentityRepo(), actor, companyId)
  } catch (error) {
    if (error instanceof AuthorizationError) {
      redirect("/access-denied")
    }
    if (error instanceof NotFoundError) {
      notFound()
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
      title="Customer profile"
      subtitle="Inspect assigned customer details, billing identity, and operational preferences."
    >
      <StaffCustomerDetailEditor
        company={detail.company}
        billingProfile={detail.billingProfile}
        members={detail.members}
        canEditCustomer={actor.staffRole === "operations"}
      />
    </WorkspaceShell>
  )
}

export default function AdminCustomerDetailPage({
  params,
}: {
  readonly params: Promise<{ companyId: string }>
}) {
  return (
    <Suspense
      fallback={
        <div className="bg-surface flex min-h-screen items-center justify-center text-sm font-medium text-muted-foreground">
          Loading customer profile...
        </div>
      }
    >
      <AdminCustomerDetailInner params={params} />
    </Suspense>
  )
}
