import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { withApiHandler } from "@/server/http/api"
import { listNotificationTemplatesPageForAdmin } from "@/server/modules/admin/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "admin.notificationTemplates.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const params = new URL(request.url).searchParams
    const rawLimit = params.get("limit")
    const parsedLimit = rawLimit ? Number(rawLimit) : undefined
    const cursor = params.get("cursor")?.trim() || undefined
    const page = await listNotificationTemplatesPageForAdmin(createAdminRepo(), actor, {
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      cursor,
    })
    return NextResponse.json(
      { data: page.items, page: { nextCursor: page.nextCursor } },
      { status: 200 },
    )
  })
}
