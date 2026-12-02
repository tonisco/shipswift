import { NextResponse } from "next/server"

import { markNotificationsReadSchema } from "@/contracts/notifications"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { markNotificationsReadForActor } from "@/server/modules/fulfilment/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "notifications.mark_read" },
    async () => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, markNotificationsReadSchema)
      const result = await markNotificationsReadForActor(createFulfilmentRepo(), actor, body)
      return NextResponse.json({ data: result }, { status: 200 })
    },
  )
}
