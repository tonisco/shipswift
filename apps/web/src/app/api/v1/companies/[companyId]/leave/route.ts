import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { leaveCompany } from "@/server/modules/identity/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.leave" },
    async (requestId) => {
      const { companyId } = await context.params
      assertValidUuid(companyId, "companyId")
      const actor = await resolveServerActor(request.headers)
      await leaveCompany(createIdentityRepo(), actor, companyId, requestId)
      return NextResponse.json({ data: { left: true } }, { status: 200 })
    },
  )
}
