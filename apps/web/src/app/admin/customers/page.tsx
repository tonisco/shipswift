import { redirect } from "next/navigation"

import { PortalPageFrame } from "@/components/portal-page-frame"
import { StaffCustomersDirectory } from "@/components/staff-views"
import { createIdentityRepo } from "@/server/composition/identity"
import { listCustomersForStaff } from "@/server/modules/identity/application/use-cases"
import { AuthorizationError } from "@/server/modules/identity/domain/errors"

export default function AdminCustomersPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/customers"
      title="Customers"
      subtitle="Customer companies assigned to your operations or finance scope."
      render={async (actor) => {
        try {
          const customers = await listCustomersForStaff(createIdentityRepo(), actor)
          return <StaffCustomersDirectory customers={customers} />
        } catch (error) {
          if (error instanceof AuthorizationError) {
            redirect("/access-denied")
          }
          throw error
        }
      }}
    />
  )
}
