import { NextResponse } from "next/server"

import { acceptQuoteOfferSchema } from "@/contracts/quotes"
import { resolveServerActor } from "@/server/auth/session"
import { createQuotesRepo } from "@/server/composition/quotes"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { acceptQuoteOffer } from "@/server/modules/quotes/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ quoteId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "quotes.accept" },
    async (requestId) => {
      const { quoteId } = await context.params
      assertValidUuid(quoteId, "quoteId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, acceptQuoteOfferSchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? ""

      const result = await acceptQuoteOffer(createQuotesRepo(), actor, quoteId, {
        versionId: body.versionId,
        idempotencyKey,
        requestId,
      })

      return NextResponse.json(
        {
          data: {
            bookingId: result.bookingId,
            reference: result.reference,
            status: result.status,
            quoteId: result.quoteId,
            versionId: result.versionId,
            currency: result.currency,
            agreedSellingMinor: result.agreedSellingMinor,
          },
        },
        { status: result.idempotentReplay ? 200 : 201 },
      )
    },
  )
}
