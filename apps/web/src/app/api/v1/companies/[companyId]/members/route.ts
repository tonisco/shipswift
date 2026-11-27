import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { listCompanyMembers } from "@/server/modules/identity/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "companies.members.list" }, async () => {
    const { companyId } = await context.params
    assertValidUuid(companyId, "companyId")
    const actor = await resolveServerActor(request.headers)
    const members = await listCompanyMembers(createIdentityRepo(), actor, companyId)
    return NextResponse.json({ data: members, page: { nextCursor: null } }, { status: 200 })
  })
}
