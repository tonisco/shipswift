import { NextResponse } from "next/server"

import { createReportExportSchema, REPORT_TYPES } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createReportExportForStaff,
  listReportExportsPageForStaff,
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
    const rawLimit = params.get("limit")
    const parsedLimit = rawLimit ? Number(rawLimit) : undefined
    const cursor = params.get("cursor")?.trim() || undefined
    const page = await listReportExportsPageForStaff(createAdminRepo(), actor, {
      reportType: reportTypeParam as ReportType | undefined,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
      cursor,
    })
    return NextResponse.json(
      { data: page.items, page: { nextCursor: page.nextCursor } },
      { status: 200 },
    )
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
