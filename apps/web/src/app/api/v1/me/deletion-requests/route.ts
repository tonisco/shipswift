import { NextResponse } from "next/server"

import { selfDeletionSchema } from "@/contracts/identity"
import { resolveServerActor } from "@/server/auth/session"
import {
  createIdentityReauthenticator,
  createIdentityRepo,
  createInvitationNotifier,
} from "@/server/composition/identity"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { requestSelfAccountDeletion } from "@/server/modules/identity/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "me.deletion_requests.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, selfDeletionSchema)
      const result = await requestSelfAccountDeletion(
        createIdentityRepo(),
        createInvitationNotifier(),
        createIdentityReauthenticator(),
        actor,
        {
          source: body.source,
          confirmEmail: body.confirmEmail,
          reason: body.reason,
          proof: {
            currentPassword: body.currentPassword,
            totpCode: body.totpCode,
          },
          requestHeaders: request.headers,
          requestId,
        },
      )
      return NextResponse.json({ data: result }, { status: 200 })
    },
  )
}
