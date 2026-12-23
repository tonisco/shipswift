import { NextResponse } from "next/server"

import { createSupportMessageSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createSupportRepo } from "@/server/composition/support"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { addSupportMessageForActor } from "@/server/modules/support/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ ticketId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "tickets.add_message" },
    async (requestId) => {
      const { ticketId } = await context.params
      assertValidUuid(ticketId, "ticketId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createSupportMessageSchema)
      const updated = await addSupportMessageForActor(createSupportRepo(), actor, ticketId, body, {
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 201 })
    },
  )
}
