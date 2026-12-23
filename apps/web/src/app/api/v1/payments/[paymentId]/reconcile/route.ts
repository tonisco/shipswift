import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo, createPaymentGatewayForProvider } from "@/server/composition/billing"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { reconcilePaymentForFinance } from "@/server/modules/billing/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ paymentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "payments.reconcile" },
    async (requestId) => {
      const { paymentId } = await context.params
      assertValidUuid(paymentId, "paymentId")
      const actor = await resolveServerActor(request.headers)

      const result = await reconcilePaymentForFinance(
        createBillingRepo(),
        createPaymentGatewayForProvider,
        actor,
        { paymentAttemptId: paymentId, requestId },
      )

      return NextResponse.json(
        {
          data: {
            paymentAttempt: result.paymentAttempt,
            unmatchedExceptionOpened: result.unmatchedExceptionOpened,
          },
        },
        { status: 200 },
      )
    },
  )
}
