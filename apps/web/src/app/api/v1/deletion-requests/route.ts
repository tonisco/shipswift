import { NextResponse } from "next/server"
import { z } from "zod"

import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { withApiHandler } from "@/server/http/api"
import { listDeletionRequestsForStaff } from "@/server/modules/identity/application/use-cases"
import { ValidationError } from "@/server/modules/identity/domain/errors"

const deletionRequestsQuerySchema = z.object({
  status: z.enum(["requested", "blocked_sole_admin", "completed"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().trim().min(1).optional(),
})

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "deletion_requests.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const url = new URL(request.url)
    const parsed = deletionRequestsQuerySchema.safeParse({
      status: url.searchParams.get("status") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
    })
    if (!parsed.success) {
      throw new ValidationError("Invalid deletion-request filter parameters.")
    }

    const page = await listDeletionRequestsForStaff(createIdentityRepo(), actor, {
      status: parsed.data.status,
      limit: parsed.data.limit,
      cursor: parsed.data.cursor,
    })

    return NextResponse.json(
      { data: page.items, page: { nextCursor: page.nextCursor } },
      { status: 200 },
    )
  })
}
