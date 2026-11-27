import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { revokeCompanyInvitation } from "@/server/modules/identity/application/use-cases"

export async function DELETE(
  request: Request,
  context: { params: Promise<{ companyId: string; invitationId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.invitations.revoke" },
    async (requestId) => {
      const { companyId, invitationId } = await context.params
      assertValidUuid(companyId, "companyId")
      assertValidUuid(invitationId, "invitationId")
      const actor = await resolveServerActor(request.headers)
      await revokeCompanyInvitation(createIdentityRepo(), actor, companyId, invitationId, requestId)
      return NextResponse.json({ data: { revoked: true } }, { status: 200 })
    },
  )
}
