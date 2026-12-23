import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { issueInvoiceForFinance } from "@/server/modules/billing/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "invoices.issue" },
    async (requestId) => {
      const { invoiceId } = await context.params
      assertValidUuid(invoiceId, "invoiceId")
      const actor = await resolveServerActor(request.headers)
      const invoice = await issueInvoiceForFinance(createBillingRepo(), actor, invoiceId, requestId)
      return NextResponse.json({ data: invoice }, { status: 200 })
    },
  )
}
