import { redirect } from "next/navigation"

import { PortalPageFrame } from "@/components/portal-page-frame"
import { StaffInquiriesAndActivity } from "@/components/staff-views"
import { createCommunicationsDeps } from "@/server/composition/communications"
import { createIdentityRepo } from "@/server/composition/identity"
import { listPublicInquiries } from "@/server/modules/communications/application/use-cases"
import { listActivityForStaff } from "@/server/modules/identity/application/use-cases"
import { AuthorizationError } from "@/server/modules/identity/domain/errors"

export default function AdminActivityPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/activity"
      title="Activity & Inquiries"
      subtitle="Review public customer inquiries and scoped immutable security/audit events."
      render={async (actor) => {
        try {
          const [auditLogs, inquiries] = await Promise.all([
            listActivityForStaff(createIdentityRepo(), actor, { limit: 50 }),
            actor.staffRole === "operations"
              ? listPublicInquiries(createCommunicationsDeps().repo, 50)
              : Promise.resolve([]),
          ])
          return (
            <StaffInquiriesAndActivity
              inquiries={inquiries}
              auditLogs={auditLogs}
              canResolveInquiries={actor.staffRole === "operations"}
            />
          )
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
