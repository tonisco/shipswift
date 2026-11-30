import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createQuotesRepo } from "@/server/composition/quotes"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { issueQuoteOfferVersion } from "@/server/modules/quotes/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ quoteId: string; versionId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "quotes.versions.issue" },
    async (requestId) => {
      const { quoteId, versionId } = await context.params
      assertValidUuid(quoteId, "quoteId")
      assertValidUuid(versionId, "versionId")
      const actor = await resolveServerActor(request.headers)
      const quote = await issueQuoteOfferVersion(
        createQuotesRepo(),
        actor,
        quoteId,
        versionId,
        requestId,
      )
      return NextResponse.json({ data: quote }, { status: 200 })
    },
  )
}
