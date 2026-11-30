import { NextResponse } from "next/server"

import { updateInquiryStatusSchema } from "@/contracts/communications"
import { resolveServerActor } from "@/server/auth/session"
import { createCommunicationsDeps } from "@/server/composition/communications"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { assertStaffOperationsQueue } from "@/server/modules/identity/domain/access"
import { NotFoundError } from "@/server/modules/identity/domain/errors"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ inquiryId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "inquiries.update" },
    async (requestId) => {
      const { inquiryId } = await context.params
      assertValidUuid(inquiryId, "inquiryId")
      const actor = await resolveServerActor(request.headers)
      const staff = assertStaffOperationsQueue(actor)
      const body = await parseJsonBody(request, updateInquiryStatusSchema)

      const updated = await createCommunicationsDeps().repo.updateInquiryStatus(inquiryId, {
        status: body.status,
        assignedStaffId: staff.userId,
        resolutionNotes: body.resolutionNotes,
        actorId: staff.userId,
        requestId,
      })

      if (!updated) {
        throw new NotFoundError("Public inquiry not found.")
      }

      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
