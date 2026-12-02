import { NextResponse } from "next/server"

import { rejectBookingSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { rejectBookingForStaff } from "@/server/modules/fulfilment/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ bookingId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "bookings.reject" },
    async (requestId) => {
      const { bookingId } = await context.params
      assertValidUuid(bookingId, "bookingId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, rejectBookingSchema)

      const updated = await rejectBookingForStaff(createFulfilmentRepo(), actor, bookingId, {
        reason: body.reason,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
