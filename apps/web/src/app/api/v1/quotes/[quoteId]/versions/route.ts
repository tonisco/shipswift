import { NextResponse } from "next/server"

import { createQuoteVersionSchema } from "@/contracts/quotes"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { createQuotesRepo } from "@/server/composition/quotes"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { createQuoteOfferVersion } from "@/server/modules/quotes/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ quoteId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "quotes.versions.create" },
    async (requestId) => {
      const { quoteId } = await context.params
      assertValidUuid(quoteId, "quoteId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createQuoteVersionSchema)
      const version = await createQuoteOfferVersion(
        createQuotesRepo(),
        createAdminRepo(),
        actor,
        quoteId,
        {
          ...body,
          requestId,
        },
      )
      return NextResponse.json({ data: version }, { status: 201 })
    },
  )
}
