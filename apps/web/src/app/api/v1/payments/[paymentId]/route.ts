import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getPaymentAttemptForActor } from "@/server/modules/billing/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ paymentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "payments.get" }, async () => {
    const { paymentId } = await context.params
    assertValidUuid(paymentId, "paymentId")
    const actor = await resolveServerActor(request.headers)
    const attempt = await getPaymentAttemptForActor(createBillingRepo(), actor, paymentId)
    return NextResponse.json({ data: attempt }, { status: 200 })
  })
}
