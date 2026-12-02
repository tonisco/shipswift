import { NextResponse } from "next/server"

import { CARRIER_STATUSES, createCarrierSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createCarrierForStaff,
  listCarriersForActor,
} from "@/server/modules/fulfilment/application/use-cases"
import type { CarrierStatus } from "@/server/modules/fulfilment/domain/fulfilment"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "carriers.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const statusParam = new URL(request.url).searchParams.get("status")?.trim() || undefined
    if (statusParam && !(CARRIER_STATUSES as readonly string[]).includes(statusParam)) {
      throw new ValidationError("Invalid carrier status filter.")
    }
    const carriers = await listCarriersForActor(
      createFulfilmentRepo(),
      actor,
      statusParam as CarrierStatus | undefined,
    )
    return NextResponse.json({ data: carriers, page: { nextCursor: null } }, { status: 200 })
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "carriers.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createCarrierSchema)
      const carrier = await createCarrierForStaff(createFulfilmentRepo(), actor, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: carrier }, { status: 201 })
    },
  )
}
