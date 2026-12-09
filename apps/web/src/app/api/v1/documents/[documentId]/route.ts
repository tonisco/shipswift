import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createDocumentsRepo } from "@/server/composition/documents"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { getDocumentForActor } from "@/server/modules/documents/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ documentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "documents.get" }, async () => {
    const { documentId } = await context.params
    assertValidUuid(documentId, "documentId")
    const actor = await resolveServerActor(request.headers)
    const doc = await getDocumentForActor(createDocumentsRepo(), actor, documentId)
    return NextResponse.json({ data: doc }, { status: 200 })
  })
}
