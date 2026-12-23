import { NextResponse } from "next/server"

import { CLAIM_STATUSES, createClaimSchema } from "@/contracts/billing"
import { resolveServerActor } from "@/server/auth/session"
import { createBillingRepo } from "@/server/composition/billing"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createClaimForActor,
  listClaimsForActor,
} from "@/server/modules/billing/application/use-cases"
import type { ClaimStatus } from "@/server/modules/billing/domain/billing"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "claims.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)
    const statusParam = searchParams.get("status")?.trim() || undefined
    if (statusParam && !(CLAIM_STATUSES as readonly string[]).includes(statusParam)) {
      throw new ValidationError("Invalid claim status filter.")
    }
    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const search = searchParams.get("q")?.trim() || undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined

    const result = await listClaimsForActor(createBillingRepo(), actor, {
      status: statusParam as ClaimStatus | undefined,
      search,
      cursor,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    })

    return NextResponse.json(
      { data: result.items, page: { nextCursor: result.nextCursor } },
      { status: 200 },
    )
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "claims.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createClaimSchema)
      const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null

      const result = await createClaimForActor(createBillingRepo(), actor, {
        ...body,
        idempotencyKey,
        requestId,
      })

      return NextResponse.json(
        { data: result.claim },
        { status: result.idempotentReplay ? 200 : 201 },
      )
    },
  )
}
