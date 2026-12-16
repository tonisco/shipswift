import { NextResponse } from "next/server"

import { previewRateRuleSchema } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { previewRateRuleQuoteForStaff } from "@/server/modules/admin/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "admin.rateRules.preview" },
    async () => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, previewRateRuleSchema)
      const preview = await previewRateRuleQuoteForStaff(createAdminRepo(), actor, body)
      return NextResponse.json({ data: preview }, { status: 200 })
    },
  )
}
