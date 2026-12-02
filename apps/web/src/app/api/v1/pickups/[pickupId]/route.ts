import { NextResponse } from "next/server"

import { updatePickupSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  getPickupForActor,
  updatePickupForActor,
} from "@/server/modules/fulfilment/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ pickupId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "pickups.get" }, async () => {
    const { pickupId } = await context.params
    assertValidUuid(pickupId, "pickupId")
    const actor = await resolveServerActor(request.headers)
    const pickup = await getPickupForActor(createFulfilmentRepo(), actor, pickupId)
    return NextResponse.json({ data: pickup }, { status: 200 })
  })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ pickupId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "pickups.update" },
    async (requestId) => {
      const { pickupId } = await context.params
      assertValidUuid(pickupId, "pickupId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updatePickupSchema)
      const updated = await updatePickupForActor(createFulfilmentRepo(), actor, pickupId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
