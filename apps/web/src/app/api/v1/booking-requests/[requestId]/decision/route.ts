import { NextResponse } from "next/server"

import { decideBookingChangeSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { decideBookingChangeRequestForStaff } from "@/server/modules/fulfilment/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ requestId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "booking_requests.decide" },
    async (apiRequestId) => {
      const { requestId } = await context.params
      assertValidUuid(requestId, "requestId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, decideBookingChangeSchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? undefined

      const { changeRequest } = await decideBookingChangeRequestForStaff(
        createFulfilmentRepo(),
        actor,
        requestId,
        {
          decision: body.decision,
          decisionReason: body.decisionReason,
          carrierOutcome: body.carrierOutcome,
          idempotencyKey,
          requestId: apiRequestId,
        },
      )

      return NextResponse.json({ data: changeRequest }, { status: 200 })
    },
  )
}
