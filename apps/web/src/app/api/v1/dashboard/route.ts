import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { createQuotesRepo } from "@/server/composition/quotes"
import { withApiHandler } from "@/server/http/api"
import { getFulfilmentOverviewForActor } from "@/server/modules/fulfilment/application/use-cases"
import { getDashboardForActor } from "@/server/modules/quotes/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "dashboard.get" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const [quotesSummary, fulfilmentSummary] = await Promise.all([
      getDashboardForActor(createQuotesRepo(), actor),
      getFulfilmentOverviewForActor(createFulfilmentRepo(), actor),
    ])

    return NextResponse.json(
      {
        data: {
          ...quotesSummary,
          fulfilment: fulfilmentSummary,
        },
      },
      { status: 200 },
    )
  })
}
