import { NextResponse } from "next/server"

import {
  createCommunicationsDeps,
  verifyAndParseEmailWebhookRequest,
} from "@/server/composition/communications"
import { withApiHandler } from "@/server/http/api"
import { handleEmailWebhookEvent } from "@/server/modules/communications/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { mutation: false, operation: "webhooks.email" }, async () => {
    const rawBody = await request.text()
    const eventInput = verifyAndParseEmailWebhookRequest({ rawBody, headers: request.headers })
    const deps = createCommunicationsDeps()
    const result = await handleEmailWebhookEvent(deps.repo, eventInput)

    return NextResponse.json(
      {
        data: {
          received: true,
          duplicate: result.duplicate,
          deliveryStatus: result.deliveryStatus,
        },
      },
      { status: 200 },
    )
  })
}
