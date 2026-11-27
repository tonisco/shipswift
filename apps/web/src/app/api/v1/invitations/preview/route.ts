import { NextResponse } from "next/server"

import { createIdentityRepo } from "@/server/composition/identity"
import { withApiHandler } from "@/server/http/api"
import { previewInvitation } from "@/server/modules/identity/application/use-cases"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "invitations.preview" }, async () => {
    const token = new URL(request.url).searchParams.get("token")?.trim()
    if (!token || token.length < 10) {
      throw new ValidationError("Invitation token query parameter is required.")
    }

    const preview = await previewInvitation(createIdentityRepo(), token)
    return NextResponse.json({ data: preview }, { status: 200 })
  })
}
