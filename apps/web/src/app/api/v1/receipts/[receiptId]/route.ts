import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getReceiptForActor } from "@/server/modules/billing/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ receiptId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "receipts.get" }, async () => {
    const { receiptId } = await context.params
    assertValidUuid(receiptId, "receiptId")
    const actor = await resolveServerActor(request.headers)
    const receipt = await getReceiptForActor(createBillingRepo(), actor, receiptId)
    return NextResponse.json({ data: receipt }, { status: 200 })
  })
}
