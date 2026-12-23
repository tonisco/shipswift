import { NextResponse } from "next/server"

import { recordSettlementSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { recordSettlementForFinance } from "@/server/modules/billing/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "invoices.record_settlement" },
    async (requestId) => {
      const { invoiceId } = await context.params
      assertValidUuid(invoiceId, "invoiceId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, recordSettlementSchema)
      const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? ""

      const result = await recordSettlementForFinance(createBillingRepo(), actor, invoiceId, {
        ...body,
        idempotencyKey,
        requestId,
      })

      return NextResponse.json(
        {
          data: {
            invoice: result.invoice,
            settlement: result.settlement,
            receipt: result.receipt,
          },
        },
        { status: result.idempotentReplay ? 200 : 201 },
      )
    },
  )
}
