import { NextResponse } from "next/server"

import { claimGuestQuoteSchema } from "@/contracts/quotes"
import { resolveServerActor } from "@/server/auth/session"
import { createQuotesRepo } from "@/server/composition/quotes"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { claimGuestQuoteRequest } from "@/server/modules/quotes/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "public.quote_requests.claim" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, claimGuestQuoteSchema)
      const claimed = await claimGuestQuoteRequest(createQuotesRepo(), actor, {
        claimToken: body.claimToken,
        requestId,
      })
      return NextResponse.json({ data: claimed }, { status: 200 })
    },
  )
}
