import { NextResponse } from "next/server"

import { retryIntegrationEventSchema } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { retryIntegrationEventForAdmin } from "@/server/modules/admin/application/use-cases"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function POST(
  request: Request,
  context: { params: Promise<{ integrationId: string; eventId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "admin.integrations.retry" },
    async (requestId) => {
      const { integrationId, eventId } = await context.params
      assertValidUuid(integrationId, "integrationId")
      assertValidUuid(eventId, "eventId")
      const actor = await resolveServerActor(request.headers)

      let reason: string | undefined
      const raw = await request.text()
      if (raw.trim().length > 0) {
        let parsedJson: unknown
        try {
          parsedJson = JSON.parse(raw)
        } catch {
          throw new ValidationError("Request body must be valid JSON.")
        }
        const validated = retryIntegrationEventSchema.safeParse(parsedJson)
        if (!validated.success) {
          throw new ValidationError("Invalid retry parameters.")
        }
        reason = validated.data.reason
      } else {
        void parseJsonBody
      }

      const retried = await retryIntegrationEventForAdmin(
        createAdminRepo(),
        actor,
        integrationId,
        eventId,
        { reason, requestId },
      )
      return NextResponse.json({ data: retried }, { status: 200 })
    },
  )
}
