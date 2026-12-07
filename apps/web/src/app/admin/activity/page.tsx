import { redirect } from "next/navigation"

import { PortalPageFrame } from "@/components/portal-page-frame"
import { StaffInquiriesAndActivity } from "@/components/staff-views"
import { createCommunicationsDeps } from "@/server/composition/communications"
import { createIdentityRepo } from "@/server/composition/identity"
import { listFailedJobsForStaff } from "@/server/composition/jobs"
import { listPublicInquiries } from "@/server/modules/communications/application/use-cases"
import {
  listActivityForStaff,
  listDeletionRequestsForStaff,
} from "@/server/modules/identity/application/use-cases"
import { AuthorizationError } from "@/server/modules/identity/domain/errors"

export default function AdminActivityPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/activity"
      title="Activity & Inquiries"
      subtitle="Review public inquiries, deletion requests, failed background jobs, and scoped audit events."
      render={async (actor) => {
        try {
          const identityRepo = createIdentityRepo()
          const canManageOpsQueues =
            actor.staffRole === "operations" || actor.staffRole === "config_admin"
          const [auditLogs, inquiriesPage, failedJobsPage, deletionRequestsPage] =
            await Promise.all([
              listActivityForStaff(identityRepo, actor, { limit: 50 }),
              actor.staffRole === "operations"
                ? listPublicInquiries(createCommunicationsDeps().repo, { limit: 50 })
                : Promise.resolve({ items: [], nextCursor: null }),
              canManageOpsQueues
                ? listFailedJobsForStaff(actor, { limit: 25 })
                : Promise.resolve({ items: [], nextCursor: null }),
              canManageOpsQueues
                ? listDeletionRequestsForStaff(identityRepo, actor, { limit: 25 })
                : Promise.resolve({ items: [], nextCursor: null }),
            ])
          return (
            <StaffInquiriesAndActivity
              inquiries={inquiriesPage.items}
              auditLogs={auditLogs}
              failedJobs={failedJobsPage.items}
              deletionRequests={deletionRequestsPage.items}
              canResolveInquiries={actor.staffRole === "operations"}
              canManageOpsQueues={canManageOpsQueues}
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
