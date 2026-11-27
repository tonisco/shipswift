import { NextResponse } from "next/server"
import { z } from "zod"

import {
  createCommunicationsDeps,
  verifyEmailWebhookRequest,
} from "@/server/composition/communications"
import { withApiHandler } from "@/server/http/api"
import { handleEmailWebhookEvent } from "@/server/modules/communications/application/use-cases"
import { ValidationError } from "@/server/modules/identity/domain/errors"

const resendWebhookPayloadSchema = z.object({
  type: z.string().trim().min(1),
  created_at: z.string().optional(),
  data: z
    .object({
      email_id: z.string().trim().min(1).optional(),
      id: z.string().trim().min(1).optional(),
      reason: z.string().optional(),
      bounce: z
        .object({
          message: z.string().optional(),
          type: z.string().optional(),
        })
        .optional(),
    })
    .passthrough()
    .optional(),
})

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { mutation: true, operation: "webhooks.email" }, async () => {
    const rawBody = await request.text()
    verifyEmailWebhookRequest({ rawBody, headers: request.headers })

    let rawJson: unknown
    try {
      rawJson = JSON.parse(rawBody)
    } catch {
      throw new ValidationError("Webhook payload must be valid JSON.")
    }

    const parsed = resendWebhookPayloadSchema.safeParse(rawJson)
    if (!parsed.success) {
      throw new ValidationError("Invalid email webhook payload shape.")
    }

    const payload = parsed.data
    const svixId = request.headers.get("svix-id")?.trim()
    const externalMessageId = payload.data?.email_id ?? payload.data?.id ?? null
    const externalEventId =
      svixId || `${payload.type}:${externalMessageId ?? "unknown"}:${payload.created_at ?? "na"}`

    const reason = payload.data?.bounce?.message ?? payload.data?.reason ?? null
    const deps = createCommunicationsDeps()

    const result = await handleEmailWebhookEvent(deps.repo, {
      provider: "resend",
      externalEventId,
      eventType: payload.type,
      externalMessageId,
      reason,
      payload: rawJson as Record<string, unknown>,
    })

    return NextResponse.json(
      {
        data: {
          received: true,
          duplicate: result.duplicate,
          deliveryStatus: result.deliveryStatus,
        },
      },
      { status: 200 },
    )
  })
}
