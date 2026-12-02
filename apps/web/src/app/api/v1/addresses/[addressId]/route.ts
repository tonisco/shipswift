import { NextResponse } from "next/server"

import { updateAddressSchema } from "@/contracts/addresses"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  deleteAddressForActor,
  updateAddressForActor,
} from "@/server/modules/fulfilment/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ addressId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "addresses.update" },
    async (requestId) => {
      const { addressId } = await context.params
      assertValidUuid(addressId, "addressId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateAddressSchema)
      const updated = await updateAddressForActor(createFulfilmentRepo(), actor, addressId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ addressId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "addresses.delete" },
    async (requestId) => {
      const { addressId } = await context.params
      assertValidUuid(addressId, "addressId")
      const actor = await resolveServerActor(request.headers)
      await deleteAddressForActor(createFulfilmentRepo(), actor, addressId, requestId)
      return NextResponse.json({ data: { deleted: true } }, { status: 200 })
    },
  )
}
