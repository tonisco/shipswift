import { NextResponse } from "next/server"

import { recordDeliverySchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  getDeliveryForActor,
  recordDeliveryForStaff,
} from "@/server/modules/fulfilment/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ shipmentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "shipments.delivery.get" }, async () => {
    const { shipmentId } = await context.params
    assertValidUuid(shipmentId, "shipmentId")
    const actor = await resolveServerActor(request.headers)
    const delivery = await getDeliveryForActor(createFulfilmentRepo(), actor, shipmentId)
    return NextResponse.json({ data: delivery }, { status: 200 })
  })
}

export async function POST(
  request: Request,
  context: { params: Promise<{ shipmentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "shipments.delivery.record" },
    async (requestId) => {
      const { shipmentId } = await context.params
      assertValidUuid(shipmentId, "shipmentId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, recordDeliverySchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? undefined

      const result = await recordDeliveryForStaff(createFulfilmentRepo(), actor, shipmentId, {
        ...body,
        idempotencyKey,
        requestId,
      })

      return NextResponse.json(
        {
          data: {
            delivery: result.delivery,
            shipmentStatus: result.shipmentStatus,
          },
        },
        { status: result.idempotentReplay ? 200 : 201 },
      )
    },
  )
}
