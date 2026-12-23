import { NextResponse } from "next/server"

import { createLossPolicySchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createLossPolicyForStaff,
  getActiveLossPolicyForActor,
} from "@/server/modules/billing/application/use-cases"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "loss_policies.get_active" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const policy = await getActiveLossPolicyForActor(createBillingRepo(), actor)
    return NextResponse.json({ data: policy }, { status: 200 })
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "loss_policies.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createLossPolicySchema)
      const policy = await createLossPolicyForStaff(createBillingRepo(), actor, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: policy }, { status: 201 })
    },
  )
}
