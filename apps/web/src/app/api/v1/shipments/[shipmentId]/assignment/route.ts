import { NextResponse } from "next/server"

import { updateShipmentAssignmentSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateShipmentAssignmentForStaff } from "@/server/modules/fulfilment/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ shipmentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "shipments.assignment.update" },
    async (requestId) => {
      const { shipmentId } = await context.params
      assertValidUuid(shipmentId, "shipmentId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateShipmentAssignmentSchema)

      const updated = await updateShipmentAssignmentForStaff(
        createFulfilmentRepo(),
        actor,
        shipmentId,
        {
          ...body,
          requestId,
        },
      )

      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
