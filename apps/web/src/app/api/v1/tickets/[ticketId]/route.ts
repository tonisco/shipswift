import { NextResponse } from "next/server"

import { updateSupportTicketSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createSupportRepo } from "@/server/composition/support"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  getSupportTicketForActor,
  updateSupportTicketForStaff,
} from "@/server/modules/support/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ ticketId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "tickets.get" }, async () => {
    const { ticketId } = await context.params
    assertValidUuid(ticketId, "ticketId")
    const actor = await resolveServerActor(request.headers)
    const ticket = await getSupportTicketForActor(createSupportRepo(), actor, ticketId)
    return NextResponse.json({ data: ticket }, { status: 200 })
  })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ ticketId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "tickets.update" },
    async (requestId) => {
      const { ticketId } = await context.params
      assertValidUuid(ticketId, "ticketId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateSupportTicketSchema)
      const updated = await updateSupportTicketForStaff(
        createSupportRepo(),
        actor,
        ticketId,
        body,
        {
          requestId,
        },
      )
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
