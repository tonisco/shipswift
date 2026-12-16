import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { listIntegrationEventsForAdmin } from "@/server/modules/admin/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ integrationId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "admin.integrations.events" }, async () => {
    const { integrationId } = await context.params
    assertValidUuid(integrationId, "integrationId")
    const actor = await resolveServerActor(request.headers)
    const result = await listIntegrationEventsForAdmin(createAdminRepo(), actor, integrationId)
    return NextResponse.json({ data: result }, { status: 200 })
  })
}
