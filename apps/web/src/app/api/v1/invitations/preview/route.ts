import { NextResponse } from "next/server"

import { createIdentityRepo, createRateLimiter } from "@/server/composition/identity"
import { getClientIp, withApiHandler } from "@/server/http/api"
import { previewInvitation } from "@/server/modules/identity/application/use-cases"
import { RateLimitError, ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "invitations.preview" }, async () => {
    const rate = await createRateLimiter().consume({
      key: `invitations.preview:${getClientIp(request)}`,
      limit: 30,
      windowSeconds: 300,
    })
    if (!rate.allowed) {
      throw new RateLimitError("Too many invitation preview attempts. Try again shortly.")
    }

    const token = new URL(request.url).searchParams.get("token")?.trim()
    if (!token || token.length < 10) {
      throw new ValidationError("Invitation token query parameter is required.")
    }

    const preview = await previewInvitation(createIdentityRepo(), token)
    return NextResponse.json({ data: preview }, { status: 200 })
  })
}
