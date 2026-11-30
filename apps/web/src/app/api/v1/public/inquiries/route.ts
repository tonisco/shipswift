import { NextResponse } from "next/server"

import { publicInquirySchema } from "@/contracts/communications"
import { createCommunicationsDeps } from "@/server/composition/communications"
import { createRateLimiter } from "@/server/composition/identity"
import { getClientIp, parseJsonBody, withApiHandler } from "@/server/http/api"
import { submitPublicInquiry } from "@/server/modules/communications/application/use-cases"
import { RateLimitError } from "@/server/modules/identity/domain/errors"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "public.inquiries.create" },
    async (requestId) => {
      const rate = await createRateLimiter().consume({
        key: `public:inquiry:${getClientIp(request)}`,
        limit: 10,
        windowSeconds: 600,
      })
      if (!rate.allowed) {
        throw new RateLimitError("Too many inquiries submitted. Please try again shortly.")
      }

      const body = await parseJsonBody(request, publicInquirySchema)
      const inquiry = await submitPublicInquiry(createCommunicationsDeps(), {
        ...body,
        requestId,
      })

      return NextResponse.json(
        {
          data: {
            id: inquiry.id,
            status: inquiry.status,
            topic: inquiry.topic,
            createdAt: inquiry.createdAt.toISOString(),
          },
        },
        { status: 201 },
      )
    },
  )
}
