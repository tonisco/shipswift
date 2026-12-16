import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getReportExportForStaff } from "@/server/modules/admin/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ exportId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "reports.exports.get" }, async () => {
    const { exportId } = await context.params
    assertValidUuid(exportId, "exportId")
    const actor = await resolveServerActor(request.headers)
    const found = await getReportExportForStaff(createAdminRepo(), actor, exportId)
    return NextResponse.json({ data: found.view }, { status: 200 })
  })
}
