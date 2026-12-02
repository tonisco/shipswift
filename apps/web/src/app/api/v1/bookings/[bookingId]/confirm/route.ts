import { NextResponse } from "next/server"

import { confirmBookingSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createCarrierBookingGateway, createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { confirmBookingForStaff } from "@/server/modules/fulfilment/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ bookingId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "bookings.confirm" },
    async (requestId) => {
      const { bookingId } = await context.params
      assertValidUuid(bookingId, "bookingId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, confirmBookingSchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? undefined

      const result = await confirmBookingForStaff(
        createFulfilmentRepo(),
        createCarrierBookingGateway(),
        actor,
        bookingId,
        {
          ...body,
          idempotencyKey,
          requestId,
        },
      )

      return NextResponse.json({ data: result }, { status: result.idempotentReplay ? 200 : 201 })
    },
  )
}
