import { NextResponse } from "next/server"

import { recordShipmentEventSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { recordShipmentEventForStaff } from "@/server/modules/fulfilment/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ shipmentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "shipments.events.create" },
    async (requestId) => {
      const { shipmentId } = await context.params
      assertValidUuid(shipmentId, "shipmentId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, recordShipmentEventSchema)

      const updated = await recordShipmentEventForStaff(createFulfilmentRepo(), actor, shipmentId, {
        ...body,
        requestId,
      })

      return NextResponse.json({ data: updated }, { status: 201 })
    },
  )
}
