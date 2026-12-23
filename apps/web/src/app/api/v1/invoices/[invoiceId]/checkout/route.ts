import { NextResponse } from "next/server"

import { createCheckoutSchema } from "@/contracts/payments"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo, createDefaultPaymentGateway } from "@/server/composition/billing"
import { getServerEnv } from "@/server/config/env"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { startInvoiceCheckoutForActor } from "@/server/modules/billing/application/use-cases"

function resolveTrustedAppUrl(request: Request, env: ReturnType<typeof getServerEnv>): string {
  const originHeader = request.headers.get("origin")?.trim()
  if (!originHeader || !/^https?:\/\//i.test(originHeader)) {
    return env.APP_URL
  }

  let candidateOrigin: string
  try {
    candidateOrigin = new URL(originHeader).origin
  } catch {
    return env.APP_URL
  }

  const requestOrigin = new URL(request.url).origin
  const appOrigin = new URL(env.APP_URL).origin
  const trustedOrigins = env.TRUSTED_ORIGINS.split(",")
    .map((entry) => entry.trim())
    .filter((entry) => /^https?:\/\//i.test(entry))

  if (
    candidateOrigin === requestOrigin ||
    candidateOrigin === appOrigin ||
    trustedOrigins.includes(candidateOrigin)
  ) {
    return candidateOrigin
  }
  return env.APP_URL
}

export async function POST(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "payments.checkout" },
    async (requestId) => {
      const { invoiceId } = await context.params
      assertValidUuid(invoiceId, "invoiceId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createCheckoutSchema)
      const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null
      const env = getServerEnv()
      const appUrl = resolveTrustedAppUrl(request, env)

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
    },
  )
}
