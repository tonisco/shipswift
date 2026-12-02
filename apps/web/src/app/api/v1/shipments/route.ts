import { NextResponse } from "next/server"

import { SHIPMENT_STATUSES } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { withApiHandler } from "@/server/http/api"
import { listShipmentsForActor } from "@/server/modules/fulfilment/application/use-cases"
import type { ShipmentStatus } from "@/server/modules/fulfilment/domain/fulfilment"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "shipments.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)
    const statusParam = searchParams.get("status")?.trim() || undefined
    if (statusParam && !(SHIPMENT_STATUSES as readonly string[]).includes(statusParam)) {
      throw new ValidationError("Invalid shipment status filter.")
    }
    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const search = searchParams.get("q")?.trim() || undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined

    const result = await listShipmentsForActor(createFulfilmentRepo(), actor, {
      status: statusParam as ShipmentStatus | undefined,
      search,
      cursor,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    })

    return NextResponse.json(
      { data: result.items, page: { nextCursor: result.nextCursor } },
      { status: 200 },
    )
  })
}
