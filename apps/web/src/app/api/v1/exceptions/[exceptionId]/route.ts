import { NextResponse } from "next/server"

import { updateExceptionSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateExceptionForStaff } from "@/server/modules/fulfilment/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ exceptionId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "exceptions.update" },
    async (requestId) => {
      const { exceptionId } = await context.params
      assertValidUuid(exceptionId, "exceptionId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateExceptionSchema)
      const updated = await updateExceptionForStaff(createFulfilmentRepo(), actor, exceptionId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
