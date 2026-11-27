import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { withApiHandler } from "@/server/http/api"
import { getMeContext } from "@/server/modules/identity/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "me.get" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const me = await getMeContext(createIdentityRepo(), actor)
    return NextResponse.json({ data: me }, { status: 200 })
  })
}
