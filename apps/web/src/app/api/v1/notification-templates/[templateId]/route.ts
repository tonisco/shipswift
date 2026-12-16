import { NextResponse } from "next/server"

import { updateNotificationTemplateSchema } from "@/contracts/admin"
import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo } from "@/server/composition/admin"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateNotificationTemplateForAdmin } from "@/server/modules/admin/application/use-cases"

export async function PATCH(
  request: Request,
  context: { params: Promise<{ templateId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "admin.notificationTemplates.update" },
    async (requestId) => {
      const { templateId } = await context.params
      assertValidUuid(templateId, "templateId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updateNotificationTemplateSchema)
      const updated = await updateNotificationTemplateForAdmin(
        createAdminRepo(),
        actor,
        templateId,
        {
          ...body,
          requestId,
        },
      )
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
