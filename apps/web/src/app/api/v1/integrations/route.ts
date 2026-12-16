import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { withApiHandler } from "@/server/http/api"
import { listIntegrationsForAdmin } from "@/server/modules/admin/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "admin.integrations.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const connections = await listIntegrationsForAdmin(createAdminRepo(), actor)
    return NextResponse.json({ data: connections }, { status: 200 })
  })
}
