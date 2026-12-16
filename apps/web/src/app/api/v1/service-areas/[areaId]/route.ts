import { NextResponse } from "next/server"

import { updateServiceAreaSchema } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateServiceAreaForAdmin } from "@/server/modules/admin/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ areaId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "admin.serviceAreas.update" },
    async (requestId) => {
      const { areaId } = await context.params
      assertValidUuid(areaId, "areaId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateServiceAreaSchema)
      const updated = await updateServiceAreaForAdmin(createAdminRepo(), actor, areaId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
