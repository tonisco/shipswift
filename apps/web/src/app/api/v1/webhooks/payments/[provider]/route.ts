import { NextResponse } from "next/server"

import { PAYMENT_PROVIDERS } from "@/contracts/payments"
import { createBillingRepo, createPaymentGatewayForProvider } from "@/server/composition/billing"
import { withApiHandler } from "@/server/http/api"
import { handlePaymentWebhook } from "@/server/modules/billing/application/use-cases"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function POST(
  request: Request,
  context: { params: Promise<{ provider: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: false, operation: "webhooks.payment" },
    async (requestId) => {
      const { provider } = await context.params
      if (!PAYMENT_PROVIDERS.includes(provider as (typeof PAYMENT_PROVIDERS)[number])) {
        throw new ValidationError(`Unsupported payment webhook provider: ${provider}.`)
      }

      const rawBody = await request.text()
      const gateway = createPaymentGatewayForProvider(
        provider,
        new URL(request.url).searchParams.get("accountId") ?? undefined,
      )
      const result = await handlePaymentWebhook(createBillingRepo(), gateway, {
        rawBody,
        headers: request.headers,
        requestId,
      })

      return NextResponse.json({ data: result }, { status: 200 })
    },
  )
}
