import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getClaimForActor } from "@/server/modules/billing/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ claimId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "claims.get" }, async () => {
    const { claimId } = await context.params
    assertValidUuid(claimId, "claimId")
    const actor = await resolveServerActor(request.headers)
    const claim = await getClaimForActor(createBillingRepo(), actor, claimId)
    return NextResponse.json({ data: claim }, { status: 200 })
  })
}
