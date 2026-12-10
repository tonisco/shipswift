import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getDisputeForActor } from "@/server/modules/billing/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ disputeId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "invoice_disputes.get" }, async () => {
    const { disputeId } = await context.params
    assertValidUuid(disputeId, "disputeId")
    const actor = await resolveServerActor(request.headers)
    const dispute = await getDisputeForActor(createBillingRepo(), actor, disputeId)
    return NextResponse.json({ data: dispute }, { status: 200 })
  })
}
