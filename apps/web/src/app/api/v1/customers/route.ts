import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { withApiHandler } from "@/server/http/api"
import { listCustomersForStaff } from "@/server/modules/identity/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "customers.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const customers = await listCustomersForStaff(createIdentityRepo(), actor)
    return NextResponse.json({ data: customers, page: { nextCursor: null } }, { status: 200 })
  })
}
