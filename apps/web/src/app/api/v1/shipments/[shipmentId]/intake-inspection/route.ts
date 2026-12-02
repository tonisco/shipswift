import { NextResponse } from "next/server"

import { recordIntakeInspectionSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { recordIntakeInspectionForStaff } from "@/server/modules/fulfilment/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ shipmentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "shipments.intake_inspection.create" },
    async (requestId) => {
      const { shipmentId } = await context.params
      assertValidUuid(shipmentId, "shipmentId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, recordIntakeInspectionSchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? undefined

      const result = await recordIntakeInspectionForStaff(
        createFulfilmentRepo(),
        actor,
        shipmentId,
        {
          ...body,
          idempotencyKey,
          requestId,
        },
      )

      return NextResponse.json(
        {
          data: {
            cargoInvoice: result.cargoInvoice,
            shipmentStatus: result.shipmentStatus,
          },
        },
        { status: result.idempotentReplay ? 200 : 201 },
      )
    },
  )
}
