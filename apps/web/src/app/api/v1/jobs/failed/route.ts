import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { listFailedJobsForStaff } from "@/server/composition/jobs"
import { withApiHandler } from "@/server/http/api"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "jobs.failed.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const url = new URL(request.url)
    const limitParam = url.searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const limit =
      parsedLimit !== undefined && Number.isFinite(parsedLimit) ? parsedLimit : undefined
    const cursor = url.searchParams.get("cursor")

    const page = await listFailedJobsForStaff(actor, { limit, cursor })
    return NextResponse.json(
      { data: page.items, page: { nextCursor: page.nextCursor } },
      { status: 200 },
    )
  })
}
