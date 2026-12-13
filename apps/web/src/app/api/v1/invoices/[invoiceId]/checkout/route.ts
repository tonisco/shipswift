import { NextResponse } from "next/server"

import { createCheckoutSchema } from "@/contracts/payments"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo, createDefaultPaymentGateway } from "@/server/composition/billing"
import { getServerEnv } from "@/server/config/env"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { startInvoiceCheckoutForActor } from "@/server/modules/billing/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "payments.checkout" }, async (requestId) => {
    const { invoiceId } = await context.params
    assertValidUuid(invoiceId, "invoiceId")
    const actor = await resolveServerActor(request.headers)
    const body = await parseJsonBody(request, createCheckoutSchema)
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null
    const env = getServerEnv()
    const originHeader = request.headers.get("origin")
    const appUrl = originHeader && /^https?:\/\//i.test(originHeader) ? originHeader : env.APP_URL

    const result = await startInvoiceCheckoutForActor(
      createBillingRepo(),
      createDefaultPaymentGateway(),
      actor,
      {
        invoiceId,
        amountMinor: body.amountMinor,
        appUrl,
        portal: body.portal,
        idempotencyKey,
        requestId,
      },
    )

    return NextResponse.json(
      { data: result.paymentAttempt },
      { status: result.idempotentReplay ? 200 : 201 },
    )
  })
}
