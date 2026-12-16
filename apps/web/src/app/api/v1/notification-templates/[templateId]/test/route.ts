import { NextResponse } from "next/server"

import { testNotificationTemplateSchema } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo, createAdminTestEmailSender } from "@/server/composition/admin"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { sendNotificationTemplateTestForAdmin } from "@/server/modules/admin/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ templateId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "admin.notificationTemplates.test" },
    async (requestId) => {
      const { templateId } = await context.params
      assertValidUuid(templateId, "templateId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, testNotificationTemplateSchema)
      const result = await sendNotificationTemplateTestForAdmin(
        createAdminRepo(),
        createAdminTestEmailSender(),
        actor,
        templateId,
        {
          ...body,
          requestId,
        },
      )
      return NextResponse.json({ data: result }, { status: 200 })
    },
  )
}
