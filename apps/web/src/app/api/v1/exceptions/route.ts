import { NextResponse } from "next/server"

import { createExceptionSchema, EXCEPTION_STATUSES } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createExceptionForStaff,
  listExceptionsForStaff,
} from "@/server/modules/fulfilment/application/use-cases"
import type { ExceptionStatus } from "@/server/modules/fulfilment/domain/fulfilment"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "exceptions.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)
    const statusParam = searchParams.get("status")?.trim() || undefined
    if (statusParam && !(EXCEPTION_STATUSES as readonly string[]).includes(statusParam)) {
      throw new ValidationError("Invalid exception status filter.")
    }
    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined

    const result = await listExceptionsForStaff(createFulfilmentRepo(), actor, {
      status: statusParam as ExceptionStatus | undefined,
      cursor,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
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
    { mutation: true, operation: "exceptions.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createExceptionSchema)
      const { item, deduplicated } = await createExceptionForStaff(createFulfilmentRepo(), actor, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: item }, { status: deduplicated ? 200 : 201 })
    },
  )
}
