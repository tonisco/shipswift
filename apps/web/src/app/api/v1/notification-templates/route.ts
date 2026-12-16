import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { withApiHandler } from "@/server/http/api"
import { listNotificationTemplatesForAdmin } from "@/server/modules/admin/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "admin.notificationTemplates.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const templates = await listNotificationTemplatesForAdmin(createAdminRepo(), actor)
    return NextResponse.json({ data: templates }, { status: 200 })
  })
}
