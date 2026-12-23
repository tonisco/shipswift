import { NextResponse } from "next/server"

import { createSupportTicketSchema, SUPPORT_TICKET_STATUSES } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createSupportRepo } from "@/server/composition/support"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { ValidationError } from "@/server/modules/identity/domain/errors"
import {
  createSupportTicketForActor,
  listSupportTicketsForActor,
} from "@/server/modules/support/application/use-cases"
import type { SupportTicketStatus } from "@/server/modules/support/domain/support"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "tickets.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)
    const statusParam = searchParams.get("status")?.trim() || undefined
    if (statusParam && !(SUPPORT_TICKET_STATUSES as readonly string[]).includes(statusParam)) {
      throw new ValidationError("Invalid support ticket status filter.")
    }
    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const search = searchParams.get("q")?.trim() || undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined

    const result = await listSupportTicketsForActor(createSupportRepo(), actor, {
      status: statusParam as SupportTicketStatus | undefined,
      search,
      cursor,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    })

    return NextResponse.json(
      { data: result.items, page: { nextCursor: result.nextCursor } },
      { status: 200 },
    )
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "tickets.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createSupportTicketSchema)
      const ticket = await createSupportTicketForActor(createSupportRepo(), actor, body, {
        requestId,
      })
      return NextResponse.json({ data: ticket }, { status: 201 })
    },
  )
}
