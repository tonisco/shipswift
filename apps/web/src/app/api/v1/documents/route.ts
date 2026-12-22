import { NextResponse } from "next/server"

import { DOCUMENT_CATEGORIES, DOCUMENT_REVIEW_STATUSES } from "@/contracts/documents"
import { resolveServerActor } from "@/server/auth/session"
import { createDocumentsRepo } from "@/server/composition/documents"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { listDocumentsForActor } from "@/server/modules/documents/application/use-cases"
import type {
  DocumentCategory,
  DocumentReviewStatus,
} from "@/server/modules/documents/domain/document"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function GET(request: Request): Promise<NextResponse> {
  return withApiHandler(request, { operation: "documents.list" }, async () => {
    const actor = await resolveServerActor(request.headers)
    const { searchParams } = new URL(request.url)

    const shipmentId = searchParams.get("shipmentId")?.trim() || undefined
    if (shipmentId) {
      assertValidUuid(shipmentId, "shipmentId")
    }
    const reviewStatusParam = searchParams.get("reviewStatus")?.trim() || undefined
    if (
      reviewStatusParam &&
      !(DOCUMENT_REVIEW_STATUSES as readonly string[]).includes(reviewStatusParam)
    ) {
      throw new ValidationError("Invalid document reviewStatus filter.")
    }

    const categoryParam = searchParams.get("category")?.trim() || undefined
    if (categoryParam && !(DOCUMENT_CATEGORIES as readonly string[]).includes(categoryParam)) {
      throw new ValidationError("Invalid document category filter.")
    }

    const limitParam = searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const search = searchParams.get("q")?.trim() || undefined
    const cursor = searchParams.get("cursor")?.trim() || undefined

    const result = await listDocumentsForActor(createDocumentsRepo(), actor, {
      shipmentId,
      reviewStatus: reviewStatusParam as DocumentReviewStatus | undefined,
      category: categoryParam as DocumentCategory | undefined,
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
