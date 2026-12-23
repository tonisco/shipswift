import { NextResponse } from "next/server"

import { updateInvoiceSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  getInvoiceForActor,
  updateInvoiceForActor,
} from "@/server/modules/billing/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "invoices.get" }, async () => {
    const { invoiceId } = await context.params
    assertValidUuid(invoiceId, "invoiceId")
    const actor = await resolveServerActor(request.headers)
    const invoice = await getInvoiceForActor(createBillingRepo(), actor, invoiceId)
    return NextResponse.json({ data: invoice }, { status: 200 })
  })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "invoices.update" },
    async (requestId) => {
      const { invoiceId } = await context.params
      assertValidUuid(invoiceId, "invoiceId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateInvoiceSchema)

      const updated = await updateInvoiceForActor(createBillingRepo(), actor, invoiceId, {
        ...body,
        requestId,
      })

      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
