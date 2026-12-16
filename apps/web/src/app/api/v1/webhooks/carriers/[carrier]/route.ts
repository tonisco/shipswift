import { NextResponse } from "next/server"

import { carrierWebhookPayloadSchema } from "@/contracts/admin"
import { createAdminRepo, getCarrierWebhookSecret } from "@/server/composition/admin"
import { withApiHandler } from "@/server/http/api"
import { verifyCarrierWebhookSignature } from "@/server/modules/admin/domain/admin"
import { UnauthenticatedError, ValidationError } from "@/server/modules/identity/domain/errors"

export async function POST(
  request: Request,
  context: { params: Promise<{ carrier: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: false, operation: "webhooks.carrier" },
    async (requestId) => {
      const { carrier } = await context.params
      const carrierSlug = carrier.trim().toLowerCase()
      if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(carrierSlug)) {
        throw new ValidationError("Invalid carrier webhook path identifier.")
      }

      const rawBody = await request.text()
      const signature =
        request.headers.get("x-carrier-signature") ?? request.headers.get("x-shipswift-signature")
      const secret = getCarrierWebhookSecret(carrierSlug)

      if (
        !verifyCarrierWebhookSignature({
          rawBody,
          signatureHeader: signature,
          secret,
        })
      ) {
        throw new UnauthenticatedError("Invalid or missing carrier webhook signature.")
      }

      let json: unknown
      try {
        json = JSON.parse(rawBody)
      } catch {
        throw new ValidationError("Webhook payload must be valid JSON.")
      }

      const parsed = carrierWebhookPayloadSchema.safeParse(json)
      if (!parsed.success) {
        throw new ValidationError("Invalid carrier webhook payload.")
      }

      const result = await createAdminRepo().ingestCarrierWebhookAtomic({
        carrierSlug,
        externalEventId: parsed.data.externalEventId,
        eventType: parsed.data.eventType,
        shipmentReference: parsed.data.shipmentReference,
        bookingReference: parsed.data.bookingReference,
        carrierReference: parsed.data.carrierReference,
        status: parsed.data.status,
        title: parsed.data.title,
        location: parsed.data.location,
        notes: parsed.data.notes,
        occurredAt: parsed.data.occurredAt ? new Date(parsed.data.occurredAt) : new Date(),
        rawPayload: (json && typeof json === "object" && !Array.isArray(json)
          ? (json as Record<string, unknown>)
          : {}) as Record<string, unknown>,
        requestId,
      })

      return NextResponse.json({ data: result }, { status: 200 })
    },
  )
}
