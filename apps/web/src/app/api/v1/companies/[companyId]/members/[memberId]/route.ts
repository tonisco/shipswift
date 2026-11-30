import { NextResponse } from "next/server"

import { updateMemberRoleSchema } from "@/contracts/companies"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  removeCompanyMember,
  updateCompanyMemberRole,
} from "@/server/modules/identity/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ companyId: string; memberId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.members.update_role" },
    async (requestId) => {
      const { companyId, memberId } = await context.params
      assertValidUuid(companyId, "companyId")
      assertValidUuid(memberId, "memberId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateMemberRoleSchema)
      const updated = await updateCompanyMemberRole(
        createIdentityRepo(),
        actor,
        companyId,
        memberId,
        body.role,
        requestId,
      )
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ companyId: string; memberId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.members.remove" },
    async (requestId) => {
      const { companyId, memberId } = await context.params
      assertValidUuid(companyId, "companyId")
      assertValidUuid(memberId, "memberId")
      const actor = await resolveServerActor(request.headers)
      await removeCompanyMember(createIdentityRepo(), actor, companyId, memberId, requestId)
      return NextResponse.json({ data: { removed: true } }, { status: 200 })
    },
  )
}
