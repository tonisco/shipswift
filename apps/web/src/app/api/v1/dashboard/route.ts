import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { getDocumentsAndBillingDashboardSummaryForActor } from "@/server/composition/billing"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { createQuotesRepo } from "@/server/composition/quotes"
import { withApiHandler } from "@/server/http/api"
import { getFulfilmentOverviewForActor } from "@/server/modules/fulfilment/application/use-cases"
import { getDashboardForActor } from "@/server/modules/quotes/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "dashboard.get" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const [quotesSummary, fulfilmentSummary, documentsAndBillingSummary] = await Promise.all([
      getDashboardForActor(createQuotesRepo(), actor),
      getFulfilmentOverviewForActor(createFulfilmentRepo(), actor),
      getDocumentsAndBillingDashboardSummaryForActor(actor),
    ])

    return NextResponse.json(
      {
        data: {
          ...quotesSummary,
          fulfilment: fulfilmentSummary,
          documentsAndBilling: documentsAndBillingSummary,
        },
      },
      { status: 200 },
    )
  })
}
