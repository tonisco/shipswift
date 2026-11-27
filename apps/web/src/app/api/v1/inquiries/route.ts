import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createCommunicationsDeps } from "@/server/composition/communications"
import { withApiHandler } from "@/server/http/api"
import { listPublicInquiries } from "@/server/modules/communications/application/use-cases"
import type { InquiryStatus } from "@/server/modules/communications/domain/email"
import { assertStaffOperationsQueue } from "@/server/modules/identity/domain/access"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "inquiries.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    assertStaffOperationsQueue(actor)
    const url = new URL(request.url)
    const statusParam = url.searchParams.get("status") as InquiryStatus | null
    const limitParam = Number(url.searchParams.get("limit") ?? "50")
    const items = await listPublicInquiries(
      createCommunicationsDeps().repo,
      Number.isFinite(limitParam) ? limitParam : 50,
      statusParam ?? undefined,
    )
    return NextResponse.json({ data: items, page: { nextCursor: null } }, { status: 200 })
  })
}
