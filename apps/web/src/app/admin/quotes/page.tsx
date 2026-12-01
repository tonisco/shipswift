import { redirect } from "next/navigation"

import { PortalPageFrame } from "@/components/portal-page-frame"
import { QuotesDirectoryView } from "@/components/quotes-views"
import { createQuotesRepo } from "@/server/composition/quotes"
import { AuthorizationError } from "@/server/modules/identity/domain/errors"
import { listQuotesForActor } from "@/server/modules/quotes/application/use-cases"

export default function AdminQuotesPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/quotes"
      title="Customer quotes"
      subtitle="Quote requests and commercial offers across your assigned customers."
      render={async (actor) => {
        try {
          const page = await listQuotesForActor(createQuotesRepo(), actor, { limit: 50 })
          return (
            <QuotesDirectoryView
              portal="admin"
              initialQuotes={page.items}
              initialNextCursor={page.nextCursor}
              canCreateRequest={actor.staffRole === "operations"}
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
