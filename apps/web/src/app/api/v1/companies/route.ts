import { NextResponse } from "next/server"

import { createCompanySchema } from "@/contracts/companies"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { createCompanyOnboarding } from "@/server/modules/identity/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createCompanySchema)
      const company = await createCompanyOnboarding(createIdentityRepo(), actor, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: company }, { status: 201 })
    },
  )
}
