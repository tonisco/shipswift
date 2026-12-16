import { NextResponse } from "next/server"

import { updateRateRuleSchema } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateRateRuleForAdmin } from "@/server/modules/admin/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ ruleId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "admin.rateRules.update" },
    async (requestId) => {
      const { ruleId } = await context.params
      assertValidUuid(ruleId, "ruleId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateRateRuleSchema)
      const updated = await updateRateRuleForAdmin(createAdminRepo(), actor, ruleId, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
