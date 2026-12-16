import { NextResponse } from "next/server"

import { reportFiltersSchema } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { withApiHandler } from "@/server/http/api"
import { getOperationsReportForStaff } from "@/server/modules/admin/application/use-cases"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "reports.operations" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const params = new URL(request.url).searchParams
    const parsed = reportFiltersSchema.safeParse({
      from: params.get("from")?.trim() || undefined,
      to: params.get("to")?.trim() || undefined,
      companyId: params.get("companyId")?.trim() || undefined,
      service: params.get("service")?.trim() || undefined,
    })
    if (!parsed.success) {
      throw new ValidationError("Invalid operations report filters.")
    }

    const report = await getOperationsReportForStaff(createAdminRepo(), actor, parsed.data)
    return NextResponse.json({ data: report }, { status: 200 })
  })
}
