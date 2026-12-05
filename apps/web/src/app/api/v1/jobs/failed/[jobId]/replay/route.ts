import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { replayFailedJobForStaff } from "@/server/composition/jobs"
import { assertValidUuid, withApiHandler } from "@/server/http/api"

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ jobId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "jobs.failed.replay" },
    async (id) => {
      const { jobId } = await context.params
      assertValidUuid(jobId, "jobId")
      const actor = await resolveServerActor(request.headers)
      const replayed = await replayFailedJobForStaff(actor, jobId, id)
      return NextResponse.json({ data: replayed }, { status: 200 })
    },
  )
}
