import { NextResponse } from "next/server"

import { createInvoiceDisputeSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createInvoiceDisputeForActor,
  listDisputesForActor,
} from "@/server/modules/billing/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "invoice_disputes.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)
    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined

    const result = await listDisputesForActor(createBillingRepo(), actor, {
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
    { mutation: true, operation: "invoice_disputes.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createInvoiceDisputeSchema)
      const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null

      const result = await createInvoiceDisputeForActor(createBillingRepo(), actor, {
        ...body,
        idempotencyKey,
        requestId,
      })

      return NextResponse.json(
        { data: result.dispute },
        { status: result.idempotentReplay ? 200 : 201 },
      )
    },
  )
}
