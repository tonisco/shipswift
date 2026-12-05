import { NextResponse } from "next/server"

import { approveLossQuoteSchema } from "@/contracts/quotes"
import { resolveServerActor } from "@/server/auth/session"
import { createQuotesRepo } from "@/server/composition/quotes"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { approveLossMakingQuoteVersionForFinance } from "@/server/modules/quotes/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ quoteId: string; versionId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "quotes.versions.approve_loss" },
    async (requestId) => {
      const { quoteId, versionId } = await context.params
      assertValidUuid(quoteId, "quoteId")
      assertValidUuid(versionId, "versionId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, approveLossQuoteSchema)
      const approved = await approveLossMakingQuoteVersionForFinance(
        createQuotesRepo(),
        actor,
        quoteId,
        versionId,
        {
          reason: body.reason,
          requestId,
        },
      )
      return NextResponse.json({ data: approved }, { status: 200 })
    },
  )
}
