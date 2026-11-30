import { NextResponse } from "next/server"

import { invitationTokenSchema } from "@/contracts/companies"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { declineCompanyInvitation } from "@/server/modules/identity/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "invitations.decline" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, invitationTokenSchema)
      const declined = await declineCompanyInvitation(
        createIdentityRepo(),
        actor,
        body.token,
        requestId,
      )
      return NextResponse.json({ data: declined }, { status: 200 })
    },
  )
}
