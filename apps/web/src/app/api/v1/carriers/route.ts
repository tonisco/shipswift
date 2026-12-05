import { NextResponse } from "next/server"

import { CARRIER_STATUSES, createCarrierSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createCarrierForStaff,
  listCarriersPageForActor,
} from "@/server/modules/fulfilment/application/use-cases"
import type { CarrierStatus } from "@/server/modules/fulfilment/domain/fulfilment"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "carriers.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const params = new URL(request.url).searchParams
    const statusParam = params.get("status")?.trim() || undefined
    if (statusParam && !(CARRIER_STATUSES as readonly string[]).includes(statusParam)) {
      throw new ValidationError("Invalid carrier status filter.")
    }
    const rawLimit = params.get("limit")
    const parsedLimit = rawLimit ? Number(rawLimit) : undefined
    const cursor = params.get("cursor")?.trim() || undefined
    const result = await listCarriersPageForActor(createFulfilmentRepo(), actor, {
      status: statusParam as CarrierStatus | undefined,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      cursor,
    })
    return NextResponse.json(
      { data: result.items, page: { nextCursor: result.nextCursor } },
      { status: 200 },
    )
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
