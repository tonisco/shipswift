import { NextResponse } from "next/server"

import { updateDeletionRequestSchema } from "@/contracts/identity"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateDeletionRequestForStaff } from "@/server/modules/identity/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ requestId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "deletion_requests.update" },
    async (auditRequestId) => {
      const { requestId: deletionRequestId } = await context.params
      assertValidUuid(deletionRequestId, "requestId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateDeletionRequestSchema)
      const updated = await updateDeletionRequestForStaff(
        createIdentityRepo(),
        actor,
        deletionRequestId,
        {
          status: body.status,
          resolutionNotes: body.resolutionNotes,
          requestId: auditRequestId,
        },
      )
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
