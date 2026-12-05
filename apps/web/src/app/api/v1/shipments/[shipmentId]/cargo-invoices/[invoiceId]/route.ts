import { NextResponse } from "next/server"

import { updateCargoInvoiceSchema } from "@/contracts/fulfilment"
import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateCargoInvoiceForActor } from "@/server/modules/fulfilment/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ shipmentId: string; invoiceId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "shipments.cargo_invoices.update" },
    async (requestId) => {
      const { shipmentId, invoiceId } = await context.params
      assertValidUuid(shipmentId, "shipmentId")
      assertValidUuid(invoiceId, "invoiceId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateCargoInvoiceSchema)

      const updated = await updateCargoInvoiceForActor(
        createFulfilmentRepo(),
        actor,
        shipmentId,
        invoiceId,
        {
          ...body,
          requestId,
        },
      )

      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
