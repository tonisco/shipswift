import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { listPaymentAttemptsForInvoiceForActor } from "@/server/modules/billing/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "invoices.list_payments" }, async () => {
    const { invoiceId } = await context.params
    assertValidUuid(invoiceId, "invoiceId")
    const actor = await resolveServerActor(request.headers)
    const attempts = await listPaymentAttemptsForInvoiceForActor(
      createBillingRepo(),
      actor,
      invoiceId,
    )
    return NextResponse.json({ data: attempts }, { status: 200 })
  })
}
