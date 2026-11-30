import { NextResponse } from "next/server"

import { updateQuoteVersionSchema } from "@/contracts/quotes"
import { resolveServerActor } from "@/server/auth/session"
import { createQuotesRepo } from "@/server/composition/quotes"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateQuoteOfferVersion } from "@/server/modules/quotes/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ quoteId: string; versionId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "quotes.versions.update" },
    async (requestId) => {
      const { quoteId, versionId } = await context.params
      assertValidUuid(quoteId, "quoteId")
      assertValidUuid(versionId, "versionId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateQuoteVersionSchema)
      const version = await updateQuoteOfferVersion(createQuotesRepo(), actor, quoteId, versionId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: version }, { status: 200 })
    },
  )
}
