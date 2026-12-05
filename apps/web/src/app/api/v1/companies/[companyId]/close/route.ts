import { NextResponse } from "next/server"

import { closeCompanySchema } from "@/contracts/companies"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityReauthenticator, createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { closeCompanyAsSoleAdmin } from "@/server/modules/identity/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.close" },
    async (requestId) => {
      const { companyId } = await context.params
      assertValidUuid(companyId, "companyId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, closeCompanySchema)
      const closed = await closeCompanyAsSoleAdmin(
        createIdentityRepo(),
        createIdentityReauthenticator(),
        actor,
        companyId,
        {
          reason: body.reason,
          proof: {
            currentPassword: body.currentPassword,
            totpCode: body.totpCode,
          },
          requestHeaders: request.headers,
          requestId,
        },
      )
      return NextResponse.json({ data: closed }, { status: 200 })
    },
  )
}
