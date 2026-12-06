import { redirect } from "next/navigation"
import { Suspense } from "react"

import { PortalPageFrame } from "@/components/portal-page-frame"
import { QuotesDirectoryView } from "@/components/quotes-views"
import { createQuotesRepo } from "@/server/composition/quotes"
import { AuthorizationError } from "@/server/modules/identity/domain/errors"
import { listQuotesForActor } from "@/server/modules/quotes/application/use-cases"

async function AdminQuotesInner({
  searchParams,
}: {
  readonly searchParams: Promise<{ companyId?: string | string[] }>
}) {
  const resolved = await searchParams
  const rawCompanyId = Array.isArray(resolved.companyId)
    ? resolved.companyId[0]
    : resolved.companyId
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const companyId = rawCompanyId && uuidRegex.test(rawCompanyId) ? rawCompanyId : undefined

  return (
    <PortalPageFrame
      portal="admin"
      nextPath={companyId ? `/admin/quotes?companyId=${companyId}` : "/admin/quotes"}
      title="Customer quotes"
      subtitle="Quote requests and commercial offers across your assigned customers."
      render={async (actor) => {
        try {
          const page = await listQuotesForActor(createQuotesRepo(), actor, {
            companyId,
            limit: 50,
          })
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

export default function AdminQuotesPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ companyId?: string | string[] }>
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-surface text-sm font-medium text-muted-foreground">
          Loading customer quotes...
        </div>
      }
    >
      <AdminQuotesInner searchParams={searchParams} />
    </Suspense>
  )
}
