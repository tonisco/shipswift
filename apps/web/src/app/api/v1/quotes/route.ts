import { NextResponse } from "next/server"

import { createQuoteRequestSchema, QUOTE_REQUEST_STATUSES } from "@/contracts/quotes"
import { resolveServerActor } from "@/server/auth/session"
import { createQuotesRepo } from "@/server/composition/quotes"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { ValidationError } from "@/server/modules/identity/domain/errors"
import {
  createCompanyQuoteRequest,
  listQuotesForActor,
} from "@/server/modules/quotes/application/use-cases"
import type { QuoteRequestStatus } from "@/server/modules/quotes/domain/quote"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "quotes.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)
    const companyIdParam = searchParams.get("companyId")?.trim() || undefined
    if (companyIdParam) {
      assertValidUuid(companyIdParam, "companyId")
    }

    const statusParam = searchParams.get("status")?.trim() || undefined
    if (statusParam && !(QUOTE_REQUEST_STATUSES as readonly string[]).includes(statusParam)) {
      throw new ValidationError("Invalid quote status filter.")
    }

    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const search = searchParams.get("q")?.trim() || undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined
    const result = await listQuotesForActor(createQuotesRepo(), actor, {
      companyId: companyIdParam,
      status: statusParam as QuoteRequestStatus | undefined,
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
    { mutation: true, operation: "quotes.create" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createQuoteRequestSchema)
      const idempotencyKey = request.headers.get("idempotency-key") ?? undefined

      const { quote, idempotentReplay } = await createCompanyQuoteRequest(
        createQuotesRepo(),
        actor,
        {
          ...body,
          idempotencyKey,
          requestId,
        },
      )

      return NextResponse.json({ data: quote }, { status: idempotentReplay ? 200 : 201 })
    },
  )
}
