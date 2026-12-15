import { NextResponse } from "next/server"

import { updateCarrierSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateCarrierForStaff } from "@/server/modules/fulfilment/application/use-cases"
import { assertCarrierManagerActor } from "@/server/modules/fulfilment/domain/fulfilment"
import { NotFoundError } from "@/server/modules/identity/domain/errors"

export async function GET(
  request: Request,
  context: { params: Promise<{ carrierId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "carriers.get" }, async () => {
    const { carrierId } = await context.params
    assertValidUuid(carrierId, "carrierId")
    const actor = await resolveServerActor(request.headers)
    assertCarrierManagerActor(actor)
    const carrier = await createFulfilmentRepo().findCarrierById(carrierId)
    if (!carrier) {
      throw new NotFoundError("Carrier not found.")
    }
    return NextResponse.json({ data: carrier }, { status: 200 })
  })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ carrierId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "carriers.update" },
    async (requestId) => {
      const { carrierId } = await context.params
      assertValidUuid(carrierId, "carrierId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateCarrierSchema)
      const updated = await updateCarrierForStaff(createFulfilmentRepo(), actor, carrierId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
