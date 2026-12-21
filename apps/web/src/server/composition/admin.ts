import { randomUUID } from "node:crypto"

import { getServerEnv } from "../config/env"
import type { AdminRepository, AdminTestEmailSender } from "../modules/admin/application/ports"
import { PrismaAdminRepository } from "../modules/admin/infrastructure/prisma-admin-repository"
import { sendTransactionalEmail } from "../modules/communications/application/use-cases"
import { createCommunicationsDeps } from "./communications"
import { createDefaultObjectStore, resolveObjectStore } from "./storage"

export function createAdminRepo(): AdminRepository {
  return new PrismaAdminRepository()
}

export function createAdminTestEmailSender(): AdminTestEmailSender {
  const communicationsDeps = createCommunicationsDeps()
  return {
    async sendTestTemplateEmail(input) {
      await sendTransactionalEmail(communicationsDeps, {
        internalMessageId: `tpl-test-${randomUUID()}`,
        to: input.toEmail,
        subject: input.subject,
        text: input.bodyText,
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

export { resolveObjectStore }
