import { NextResponse } from "next/server"

import { decideInvoiceDisputeSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { decideInvoiceDisputeForFinance } from "@/server/modules/billing/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ disputeId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "invoice_disputes.decide" },
    async (requestId) => {
      const { disputeId } = await context.params
      assertValidUuid(disputeId, "disputeId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, decideInvoiceDisputeSchema)

      const updated = await decideInvoiceDisputeForFinance(createBillingRepo(), actor, disputeId, {
        ...body,
        requestId,
      })

      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
