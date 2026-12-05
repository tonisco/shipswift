import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { withApiHandler } from "@/server/http/api"
import { listCustomersForStaffPage } from "@/server/modules/identity/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "customers.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const url = new URL(request.url)
    const limitParam = url.searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const limit =
      parsedLimit !== undefined && Number.isFinite(parsedLimit) ? parsedLimit : undefined
    const cursor = url.searchParams.get("cursor")

    const page = await listCustomersForStaffPage(createIdentityRepo(), actor, { limit, cursor })
    return NextResponse.json(
      { data: page.items, page: { nextCursor: page.nextCursor } },
      { status: 200 },
    )
  })
}
