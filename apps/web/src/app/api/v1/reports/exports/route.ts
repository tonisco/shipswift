import { NextResponse } from "next/server"

import { createReportExportSchema, REPORT_TYPES } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createReportExportForStaff,
  listReportExportsForStaff,
} from "@/server/modules/admin/application/use-cases"
import type { ReportType } from "@/server/modules/admin/domain/admin"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "reports.exports.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const params = new URL(request.url).searchParams
    const reportTypeParam = params.get("reportType")?.trim() || undefined
    if (reportTypeParam && !(REPORT_TYPES as readonly string[]).includes(reportTypeParam)) {
      throw new ValidationError("Invalid reportType filter.")
    }
    const exportsList = await listReportExportsForStaff(
      createAdminRepo(),
      actor,
      reportTypeParam as ReportType | undefined,
    )
    return NextResponse.json({ data: exportsList }, { status: 200 })
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "reports.exports.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createReportExportSchema)
      const created = await createReportExportForStaff(createAdminRepo(), actor, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: created }, { status: 201 })
    },
  )
}
