import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getShipmentForActor } from "@/server/modules/fulfilment/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ shipmentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "shipments.get" }, async () => {
    const { shipmentId } = await context.params
    assertValidUuid(shipmentId, "shipmentId")
    const actor = await resolveServerActor(request.headers)
    const shipment = await getShipmentForActor(createFulfilmentRepo(), actor, shipmentId)
    return NextResponse.json({ data: shipment }, { status: 200 })
  })
}
