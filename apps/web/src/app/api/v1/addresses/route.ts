import { NextResponse } from "next/server"

import { createAddressSchema } from "@/contracts/addresses"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createAddressForActor,
  listAddressesPageForActor,
} from "@/server/modules/fulfilment/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "addresses.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const params = new URL(request.url).searchParams
    const rawLimit = params.get("limit")
    const parsedLimit = rawLimit ? Number(rawLimit) : undefined
    const cursor = params.get("cursor")?.trim() || undefined
    const result = await listAddressesPageForActor(createFulfilmentRepo(), actor, {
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
    { mutation: true, operation: "addresses.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createAddressSchema)
      const address = await createAddressForActor(createFulfilmentRepo(), actor, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: address }, { status: 201 })
    },
  )
}
