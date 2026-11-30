import { NextResponse } from "next/server"

import { publicQuoteRequestSchema } from "@/contracts/quotes"
import { createIdentityRepo, createRateLimiter } from "@/server/composition/identity"
import { createQuotesRepo } from "@/server/composition/quotes"
import { getClientIp, parseJsonBody, withApiHandler } from "@/server/http/api"
import { RateLimitError } from "@/server/modules/identity/domain/errors"
import { submitPublicQuoteRequest } from "@/server/modules/quotes/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "public.quote_requests.create" },
    async (requestId) => {
      const ip = getClientIp(request)
      const rateLimit = await createRateLimiter().consume({
        key: `public-quote:${ip}`,
        limit: 12,
        windowSeconds: 300,
      })

      if (!rateLimit.allowed) {
        await createIdentityRepo().recordAuditEvent({
          action: "public.quote_rate_limited",
          resourceType: "rate_limit",
          requestId,
          metadata: { ip },
        })
        throw new RateLimitError("Too many quote requests submitted. Please wait a few minutes.")
      }

      const body = await parseJsonBody(request, publicQuoteRequestSchema)
      const created = await submitPublicQuoteRequest(createQuotesRepo(), {
        ...body,
        requestId,
      })

      return NextResponse.json({ data: created }, { status: 201 })
    },
  )
}
