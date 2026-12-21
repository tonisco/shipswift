import { z } from "zod"

import { carrierWebhookPayloadSchema } from "../../../../contracts/admin"
import { getPrismaClient } from "../../../infrastructure/prisma"
import { PrismaFulfilmentRepository } from "../../fulfilment/infrastructure/prisma-fulfilment-repository"
import { DomainError, ValidationError } from "../../identity/domain/errors"

const queuedCallback = carrierWebhookPayloadSchema.extend({
  webhookId: z.string().uuid(),
  carrierId: z.string().uuid(),
  requestId: z.string(),
  occurredAt: z.string().datetime(),
})

export async function processCarrierWebhook(payload: unknown): Promise<void> {
  const input = queuedCallback.parse(payload)
  const db = getPrismaClient()
  const event = await db.webhookEvent.findUniqueOrThrow({ where: { id: input.webhookId } })
  if (event.status !== "received") return
  try {
    if (
      event.provider !== "carrier:" + input.carrierId ||
      event.externalEventId !== input.externalEventId
    )
      throw new ValidationError("Carrier event mismatch.")
    if (input.shipmentReference || input.bookingReference || input.status) {
      if (!input.shipmentReference && !input.bookingReference)
        throw new ValidationError("Missing shipment or booking reference.")
      const shipment = await db.shipment.findFirst({
        where: {
          carrierId: input.carrierId,
          ...(input.shipmentReference
            ? { reference: input.shipmentReference.toUpperCase() }
            : { booking: { reference: input.bookingReference!.toUpperCase() } }),
        },
        select: { id: true, status: true },
      })
      if (!shipment) throw new ValidationError("No matching carrier shipment.")
      await new PrismaFulfilmentRepository().recordShipmentEventAtomic({
        shipmentId: shipment.id,
        expectedCarrier: {
          id: input.carrierId,
          bookingReference: input.bookingReference,
          carrierReference: input.carrierReference,
        },
        status: input.status ?? shipment.status,
        title: input.title ?? "Carrier update (" + input.eventType + ")",
        location: input.location ?? null,
        notes: input.notes ?? null,
        internalNote: "Carrier webhook " + event.id,
        nextMilestone: null,
        estimatedArrivalAt: null,
        occurredAt: new Date(input.occurredAt),
        externalEventId: "carrier:" + event.id,
        actorId: null,
        requestId: input.requestId,
      })
    }
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    await db.$transaction([
      db.webhookEvent.updateMany({
        where: { id: event.id, status: "received" },
        data: { status: "failed", processedAt: new Date() },
      }),
      db.integrationConnection.updateMany({
        where: { providerKey: "carrier_webhook" },
        data: { healthStatus: "degraded", lastErrorSummary: "Carrier update requires review." },
      }),
    ])
    return
  }
  const processedAt = new Date()
  await db.$transaction([
    db.webhookEvent.updateMany({
      where: { id: event.id, status: "received" },
      data: { status: "processed", processedAt },
    }),
    db.integrationConnection.updateMany({
      where: { providerKey: "carrier_webhook" },
      data: {
        healthStatus: "healthy",
        lastErrorSummary: null,
        lastEventAt: processedAt,
      },
    }),
  ])
}
