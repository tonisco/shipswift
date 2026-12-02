import { NextResponse } from "next/server"

import { createCargoInvoiceSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { createCargoInvoiceForActor } from "@/server/modules/fulfilment/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ shipmentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "shipments.cargo_invoices.create" },
    async (requestId) => {
      const { shipmentId } = await context.params
      assertValidUuid(shipmentId, "shipmentId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createCargoInvoiceSchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? undefined

      const { cargoInvoice, replacementBookingId, replacementBookingReference, idempotentReplay } =
        await createCargoInvoiceForActor(createFulfilmentRepo(), actor, shipmentId, {
          ...body,
          idempotencyKey,
          requestId,
        })

      return NextResponse.json(
        {
          data: cargoInvoice,
          ...(replacementBookingId ? { replacementBookingId, replacementBookingReference } : {}),
        },
        { status: idempotentReplay ? 200 : 201 },
      )
    },
  )
}
