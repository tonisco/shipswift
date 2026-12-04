import { NextResponse } from "next/server"
import { z } from "zod"

import { resolveServerActor } from "@/server/auth/session"
import { createCommunicationsDeps } from "@/server/composition/communications"
import { withApiHandler } from "@/server/http/api"
import { listPublicInquiries } from "@/server/modules/communications/application/use-cases"
import { assertStaffOperationsQueue } from "@/server/modules/identity/domain/access"
import { ValidationError } from "@/server/modules/identity/domain/errors"

const inquiryQuerySchema = z.object({
  status: z.enum(["received", "queued", "dispatched", "failed", "resolved"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().trim().min(1).optional(),
})

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "inquiries.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    assertStaffOperationsQueue(actor)
    const url = new URL(request.url)
    const parsed = inquiryQuerySchema.safeParse({
      status: url.searchParams.get("status") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
    })
    if (!parsed.success) {
      throw new ValidationError("Invalid inquiry filter parameters.", {
        status: ["Choose a valid inquiry status filter."],
      })
    }

    const page = await listPublicInquiries(createCommunicationsDeps().repo, {
      limit: parsed.data.limit ?? 50,
      status: parsed.data.status,
      cursor: parsed.data.cursor,
    })
    return NextResponse.json(
      { data: page.items, page: { nextCursor: page.nextCursor } },
      { status: 200 },
    )
  })
}
