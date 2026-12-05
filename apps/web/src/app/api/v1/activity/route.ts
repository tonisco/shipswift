import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { listActivityForStaffPage } from "@/server/modules/identity/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "activity.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const url = new URL(request.url)
    const companyId = url.searchParams.get("companyId") ?? undefined
    if (companyId) {
      assertValidUuid(companyId, "companyId")
    }
    const limitParam = Number(url.searchParams.get("limit") ?? "50")
    const cursor = url.searchParams.get("cursor")
    const page = await listActivityForStaffPage(createIdentityRepo(), actor, {
      companyId,
      limit: Number.isFinite(limitParam) ? limitParam : 50,
      cursor,
    })
    return NextResponse.json(
      { data: page.items, page: { nextCursor: page.nextCursor } },
      { status: 200 },
    )
  })
}
