import { NextResponse } from "next/server"

import { createRefundRequestSchema } from "@/contracts/payments"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createRefundRequestForActor,
  listRefundsForActor,
} from "@/server/modules/billing/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "refunds.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)
    const invoiceId = searchParams.get("invoiceId")?.trim() || undefined
    if (invoiceId) {
      assertValidUuid(invoiceId, "invoiceId")
    }
    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined

    const result = await listRefundsForActor(createBillingRepo(), actor, {
      invoiceId,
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
    { mutation: true, operation: "refunds.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createRefundRequestSchema)
      const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null

      const result = await createRefundRequestForActor(createBillingRepo(), actor, {
        ...body,
        idempotencyKey,
        requestId,
      })

      return NextResponse.json(
        { data: result.refund },
        { status: result.idempotentReplay ? 200 : 201 },
      )
    },
  )
}
