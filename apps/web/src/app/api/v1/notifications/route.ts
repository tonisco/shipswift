import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { withApiHandler } from "@/server/http/api"
import { listNotificationsForActor } from "@/server/modules/fulfilment/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "notifications.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)
    const unreadOnly = searchParams.get("unreadOnly") === "true"
    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined

    const result = await listNotificationsForActor(createFulfilmentRepo(), actor, {
      unreadOnly,
      cursor,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    })

    return NextResponse.json(
      {
        data: result.items,
        meta: { unreadCount: result.unreadCount },
        page: { nextCursor: result.nextCursor },
      },
      { status: 200 },
    )
  })
}
