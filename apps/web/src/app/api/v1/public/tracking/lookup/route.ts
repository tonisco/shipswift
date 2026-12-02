import { NextResponse } from "next/server"

import { publicTrackingLookupSchema } from "@/contracts/fulfilment"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { createRateLimiter } from "@/server/composition/identity"
import { getClientIp, parseJsonBody, withApiHandler } from "@/server/http/api"
import { lookupPublicShipmentTracking } from "@/server/modules/fulfilment/application/use-cases"
import { RateLimitError } from "@/server/modules/identity/domain/errors"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "public.tracking.lookup" },
    async () => {
      const rate = await createRateLimiter().consume({
        key: `public:tracking:${getClientIp(request)}`,
        limit: 30,
        windowSeconds: 300,
      })
      if (!rate.allowed) {
        throw new RateLimitError("Too many tracking lookups. Please wait before trying again.")
      }

      const body = await parseJsonBody(request, publicTrackingLookupSchema)
      const tracking = await lookupPublicShipmentTracking(createFulfilmentRepo(), body.reference)
      return NextResponse.json({ data: tracking }, { status: 200 })
    },
  )
}
