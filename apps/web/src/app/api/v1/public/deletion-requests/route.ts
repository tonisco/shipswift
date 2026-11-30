import { NextResponse } from "next/server"

import { publicDeletionRequestSchema } from "@/contracts/identity"
import {
  createIdentityRepo,
  createInvitationNotifier,
  createRateLimiter,
} from "@/server/composition/identity"
import { getClientIp, parseJsonBody, withApiHandler } from "@/server/http/api"
import { submitPublicDeletionRequest } from "@/server/modules/identity/application/use-cases"
import { RateLimitError } from "@/server/modules/identity/domain/errors"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "public.deletion_requests.create" },
    async (requestId) => {
      const rate = await createRateLimiter().consume({
        key: `public:deletion:${getClientIp(request)}`,
        limit: 5,
        windowSeconds: 900,
      })
      if (!rate.allowed) {
        throw new RateLimitError("Too many deletion requests. Please wait before trying again.")
      }

      const body = await parseJsonBody(request, publicDeletionRequestSchema)
      const record = await submitPublicDeletionRequest(
        createIdentityRepo(),
        createInvitationNotifier(),
        {
          email: body.email,
          reason: body.reason,
          requestId,
        },
      )

      return NextResponse.json(
        {
          data: {
            id: record.id,
            status: record.status,
            retainedSummary: record.retainedSummary,
            createdAt: record.createdAt.toISOString(),
          },
        },
        { status: 201 },
      )
    },
  )
}
