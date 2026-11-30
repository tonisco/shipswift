import { NextResponse } from "next/server"

import { updateCompanySchema } from "@/contracts/companies"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  getCompanyDetails,
  updateCompanyDetails,
} from "@/server/modules/identity/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "companies.get" }, async () => {
    const { companyId } = await context.params
    assertValidUuid(companyId, "companyId")
    const actor = await resolveServerActor(request.headers)
    const company = await getCompanyDetails(createIdentityRepo(), actor, companyId)
    return NextResponse.json({ data: company }, { status: 200 })
  })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.update" },
    async (requestId) => {
      const { companyId } = await context.params
      assertValidUuid(companyId, "companyId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateCompanySchema)
      const company = await updateCompanyDetails(createIdentityRepo(), actor, companyId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: company }, { status: 200 })
    },
  )
}
