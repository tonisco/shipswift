import { NextResponse } from "next/server"

import { decideRefundSchema } from "@/contracts/payments"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo, createPaymentGatewayForProvider } from "@/server/composition/billing"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { decideRefundForFinance } from "@/server/modules/billing/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ refundId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "refunds.decide" },
    async (requestId) => {
      const { refundId } = await context.params
      assertValidUuid(refundId, "refundId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, decideRefundSchema)
      const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null

      const result = await decideRefundForFinance(
        createBillingRepo(),
        createPaymentGatewayForProvider,
        actor,
        refundId,
        body.action === "prepare"
          ? {
              action: "prepare",
              approvedAmountMinor: body.approvedAmountMinor,
              decisionNote: body.decisionNote,
              requestId,
            }
          : body.action === "approve"
            ? {
                action: "approve",
                decisionNote: body.decisionNote,
                expectedApprovedAmountMinor: body.expectedApprovedAmountMinor,
                idempotencyKey,
                requestId,
              }
            : body.action === "decline"
              ? {
                  action: "decline",
                  decisionNote: body.decisionNote,
                  requestId,
                }
              : {
                  action: "reconcile",
                  providerRefundId: body.providerRefundId,
                  decisionNote: body.decisionNote,
                  requestId,
                },
      )

      return NextResponse.json({ data: result.refund }, { status: 200 })
    },
  )
}
