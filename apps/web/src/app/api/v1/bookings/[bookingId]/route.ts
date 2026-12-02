import { NextResponse } from "next/server"

import { updateBookingDetailsSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  getBookingForActor,
  updateBookingDetailsForActor,
} from "@/server/modules/fulfilment/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ bookingId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "bookings.get" }, async () => {
    const { bookingId } = await context.params
    assertValidUuid(bookingId, "bookingId")
    const actor = await resolveServerActor(request.headers)
    const booking = await getBookingForActor(createFulfilmentRepo(), actor, bookingId)
    return NextResponse.json({ data: booking }, { status: 200 })
  })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ bookingId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "bookings.update" },
    async (requestId) => {
      const { bookingId } = await context.params
      assertValidUuid(bookingId, "bookingId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateBookingDetailsSchema)
      const updated = await updateBookingDetailsForActor(createFulfilmentRepo(), actor, bookingId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
