import { NextResponse } from "next/server"

import { decideClaimSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { decideClaimForActor } from "@/server/modules/billing/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ claimId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "claims.decide" },
    async (requestId) => {
      const { claimId } = await context.params
      assertValidUuid(claimId, "claimId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, decideClaimSchema)
      const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null

      const result = await decideClaimForActor(createBillingRepo(), actor, claimId, {
        ...body,
        ...(body.action === "operational_review" ? {} : { idempotencyKey }),
        requestId,
      })

      return NextResponse.json({ data: result.claim }, { status: 200 })
    },
  )
}
