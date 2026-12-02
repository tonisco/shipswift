import { NextResponse } from "next/server"

import { createBookingCancellationSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { createBookingChangeRequestForCustomer } from "@/server/modules/fulfilment/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ bookingId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "bookings.cancellations.create" },
    async (requestId) => {
      const { bookingId } = await context.params
      assertValidUuid(bookingId, "bookingId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createBookingCancellationSchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? undefined

      const { changeRequest, idempotentReplay } = await createBookingChangeRequestForCustomer(
        createFulfilmentRepo(),
        actor,
        bookingId,
        {
          type: "cancellation",
          reason: body.reason,
          idempotencyKey,
          requestId,
        },
      )

      return NextResponse.json({ data: changeRequest }, { status: idempotentReplay ? 200 : 201 })
    },
  )
}
