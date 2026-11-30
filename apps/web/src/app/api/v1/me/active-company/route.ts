import { NextResponse } from "next/server"

import { switchActiveCompanySchema } from "@/contracts/identity"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { switchActiveCompany } from "@/server/modules/identity/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "me.active_company.switch" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, switchActiveCompanySchema)
      const result = await switchActiveCompany(
        createIdentityRepo(),
        actor,
        body.companyId,
        requestId,
      )
      return NextResponse.json({ data: result }, { status: 200 })
    },
  )
}
