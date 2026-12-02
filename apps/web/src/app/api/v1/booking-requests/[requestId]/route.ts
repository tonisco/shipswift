import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getBookingChangeRequestForActor } from "@/server/modules/fulfilment/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ requestId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "booking_requests.get" }, async () => {
    const { requestId } = await context.params
    assertValidUuid(requestId, "requestId")
    const actor = await resolveServerActor(request.headers)
    const record = await getBookingChangeRequestForActor(createFulfilmentRepo(), actor, requestId)
    return NextResponse.json({ data: record }, { status: 200 })
  })
}
