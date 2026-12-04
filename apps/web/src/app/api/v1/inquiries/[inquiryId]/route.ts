import { NextResponse } from "next/server"

import { updateInquiryStatusSchema } from "@/contracts/communications"
import { resolveServerActor } from "@/server/auth/session"
import { createCommunicationsDeps } from "@/server/composition/communications"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updatePublicInquiryStatusForStaff } from "@/server/modules/communications/application/use-cases"
import { assertStaffOperationsQueue } from "@/server/modules/identity/domain/access"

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

      const updated = await updatePublicInquiryStatusForStaff(createCommunicationsDeps().repo, {
        inquiryId,
        status: body.status,
        resolutionNotes: body.resolutionNotes,
        actorId: staff.userId,
        requestId,
      })

      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
