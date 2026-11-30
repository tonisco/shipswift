import { NextResponse } from "next/server"

import { updateBillingSettingsSchema } from "@/contracts/companies"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  getCompanyBillingSettings,
  updateCompanyBillingSettings,
} from "@/server/modules/identity/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "companies.billing.get" }, async () => {
    const { companyId } = await context.params
    assertValidUuid(companyId, "companyId")
    const actor = await resolveServerActor(request.headers)
    const profile = await getCompanyBillingSettings(createIdentityRepo(), actor, companyId)
    return NextResponse.json({ data: profile }, { status: 200 })
  })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.billing.update" },
    async (requestId) => {
      const { companyId } = await context.params
      assertValidUuid(companyId, "companyId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateBillingSettingsSchema)
      const profile = await updateCompanyBillingSettings(createIdentityRepo(), actor, companyId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: profile }, { status: 200 })
    },
  )
}
