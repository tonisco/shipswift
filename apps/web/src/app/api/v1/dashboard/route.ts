import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createQuotesRepo } from "@/server/composition/quotes"
import { withApiHandler } from "@/server/http/api"
import { getDashboardForActor } from "@/server/modules/quotes/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "dashboard.get" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const dashboard = await getDashboardForActor(createQuotesRepo(), actor)
    return NextResponse.json({ data: dashboard }, { status: 200 })
  })
}
