import { randomUUID } from "node:crypto"

import { getServerEnv } from "../config/env"
import type { AdminRepository, AdminTestEmailSender } from "../modules/admin/application/ports"
import { PrismaAdminRepository } from "../modules/admin/infrastructure/prisma-admin-repository"
import { renderTransactionalEmailHtml } from "../modules/communications/domain/email"
import { createEmailSenderFromEnv } from "./communications"
import { createDefaultObjectStore } from "./storage"

export function createAdminRepo(): AdminRepository {
  return new PrismaAdminRepository()
}

export function createAdminTestEmailSender(): AdminTestEmailSender {
  const emailSender = createEmailSenderFromEnv()
  return {
    async sendTestTemplateEmail(input) {
      await emailSender.send({
        internalMessageId: `tpl-test-${randomUUID()}`,
        to: input.toEmail,
        subject: input.subject,
        text: input.bodyText,
        html: renderTransactionalEmailHtml({
          subject: input.subject,
          text: input.bodyText,
        }),
        templateName: "admin_notification_template_test",
      })
    },
  }
}

export function getCarrierWebhookSecret(carrierId: string): string | undefined {
  const env = getServerEnv()
  return env.CARRIER_WEBHOOK_CARRIER_ID === carrierId ? env.CARRIER_WEBHOOK_SECRET : undefined
}

export function getReportExportObjectStore() {
  return createDefaultObjectStore()
}
