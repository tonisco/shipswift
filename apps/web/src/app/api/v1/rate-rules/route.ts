import { NextResponse } from "next/server"

import { createRateRuleSchema, RATE_RULE_STATUSES } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createRateRuleForAdmin,
  listRateRulesPageForAdmin,
} from "@/server/modules/admin/application/use-cases"
import type { RateRuleStatus } from "@/server/modules/admin/domain/admin"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "admin.rateRules.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const params = new URL(request.url).searchParams
    const statusParam = params.get("status")?.trim() || undefined
    if (statusParam && !(RATE_RULE_STATUSES as readonly string[]).includes(statusParam)) {
      throw new ValidationError("Invalid rate rule status filter.")
    }
    const service = params.get("service")?.trim() || undefined
    const rawLimit = params.get("limit")
    const parsedLimit = rawLimit ? Number(rawLimit) : undefined
    const cursor = params.get("cursor")?.trim() || undefined
    const page = await listRateRulesPageForAdmin(createAdminRepo(), actor, {
      service,
      status: statusParam as RateRuleStatus | undefined,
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
    { mutation: true, operation: "admin.rateRules.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createRateRuleSchema)
      const created = await createRateRuleForAdmin(createAdminRepo(), actor, {
        ...body,
        requestId,
      })
      return NextResponse.json({ data: created }, { status: 201 })
    },
  )
}
