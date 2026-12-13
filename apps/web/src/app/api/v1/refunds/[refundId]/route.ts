import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getRefundForActor } from "@/server/modules/billing/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ refundId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "refunds.get" }, async () => {
    const { refundId } = await context.params
    assertValidUuid(refundId, "refundId")
    const actor = await resolveServerActor(request.headers)
    const refund = await getRefundForActor(createBillingRepo(), actor, refundId)
    return NextResponse.json({ data: refund }, { status: 200 })
  })
}
