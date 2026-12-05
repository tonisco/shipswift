import { NextResponse } from "next/server"

import { updateQuoteDraftSchema } from "@/contracts/quotes"
import { resolveServerActor } from "@/server/auth/session"
import { createQuotesRepo } from "@/server/composition/quotes"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  getQuoteDetailForActor,
  updateQuoteDraftForCustomer,
} from "@/server/modules/quotes/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ quoteId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "quotes.get" }, async () => {
    const { quoteId } = await context.params
    assertValidUuid(quoteId, "quoteId")
    const actor = await resolveServerActor(request.headers)
    const quote = await getQuoteDetailForActor(createQuotesRepo(), actor, quoteId)
    return NextResponse.json({ data: quote }, { status: 200 })
  })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ quoteId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "quotes.update_draft" },
    async (requestId) => {
      const { quoteId } = await context.params
      assertValidUuid(quoteId, "quoteId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateQuoteDraftSchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? undefined
      const updated = await updateQuoteDraftForCustomer(createQuotesRepo(), actor, quoteId, {
        ...body,
        idempotencyKey,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
