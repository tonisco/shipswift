import { NextResponse } from "next/server"

import { createClaimMessageSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { addClaimMessageForActor } from "@/server/modules/billing/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ claimId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "claims.add_message" },
    async (requestId) => {
      const { claimId } = await context.params
      assertValidUuid(claimId, "claimId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createClaimMessageSchema)

      const updated = await addClaimMessageForActor(createBillingRepo(), actor, claimId, {
        ...body,
        requestId,
      })

      return NextResponse.json({ data: updated }, { status: 201 })
    },
  )
}
