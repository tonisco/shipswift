import { NextResponse } from "next/server"

import { createInvitationSchema } from "@/contracts/companies"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo, createInvitationNotifier } from "@/server/composition/identity"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import {
  createCompanyInvitation,
  listCompanyInvitationsPage,
} from "@/server/modules/identity/application/use-cases"

export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "companies.invitations.list" }, async () => {
    const { companyId } = await context.params
    assertValidUuid(companyId, "companyId")
    const actor = await resolveServerActor(request.headers)
    const url = new URL(request.url)
    const limitParam = url.searchParams.get("limit")
    const parsedLimit = limitParam ? Number(limitParam) : undefined
    const limit =
      parsedLimit !== undefined && Number.isFinite(parsedLimit) ? parsedLimit : undefined
    const cursor = url.searchParams.get("cursor")

    const page = await listCompanyInvitationsPage(createIdentityRepo(), actor, companyId, {
      limit,
      cursor,
    })
    return NextResponse.json(
      { data: page.items, page: { nextCursor: page.nextCursor } },
      { status: 200 },
    )
  })
}

export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "companies.invitations.create" },
    async (requestId) => {
      const { companyId } = await context.params
      assertValidUuid(companyId, "companyId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createInvitationSchema)
      const { invitation } = await createCompanyInvitation(
        createIdentityRepo(),
        createInvitationNotifier(),
        actor,
        companyId,
        {
          ...body,
          requestId,
        },
      )
      return NextResponse.json({ data: invitation }, { status: 201 })
    },
  )
}
