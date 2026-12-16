import { getServerEnv } from "../config/env"
import { logWarn } from "../infrastructure/logger"
import { getPrismaClient } from "../infrastructure/prisma"
import type { EmailSender } from "../modules/communications/application/ports"
import type { CommunicationsServiceDeps } from "../modules/communications/application/use-cases"
import type { EmailWebhookEventInput } from "../modules/communications/domain/email"
import { ConsoleEmailSender } from "../modules/communications/infrastructure/console-email-sender"
import { PgCommunicationsRepository } from "../modules/communications/infrastructure/pg-communications-repository"
import { ResendEmailSender } from "../modules/communications/infrastructure/resend-email-sender"
import {
  parseResendWebhookPayload,
  verifyResendWebhookSignature,
} from "../modules/communications/infrastructure/resend-webhook-verifier"
import { AuthorizationError } from "../modules/identity/domain/errors"

function isLocalHostname(appUrl: string): boolean {
  try {
    const hostname = new URL(appUrl).hostname
    return hostname === "localhost" || hostname === "127.0.0.1"
  } catch {
    return false
  }
}

export function createEmailSenderFromEnv(): EmailSender {
  const env = getServerEnv()
  if (env.EMAIL_PROVIDER === "resend" && env.RESEND_API_KEY) {
    return new ResendEmailSender({
      apiKey: env.RESEND_API_KEY,
      fromAddress: env.EMAIL_FROM,
    })
  }

  if (
    env.EMAIL_PROVIDER === "resend" &&
    env.NODE_ENV === "production" &&
    !isLocalHostname(env.APP_URL)
  ) {
    throw new Error(
      "RESEND_API_KEY is required when EMAIL_PROVIDER=resend in non-local production.",
    )
  }

  if (env.EMAIL_PROVIDER === "resend" && !env.RESEND_API_KEY) {
    logWarn("RESEND_API_KEY is unset; falling back to ConsoleEmailSender", {
      operation: "communications.setup",
    })
  }

  return new ConsoleEmailSender({
    fromAddress: env.EMAIL_FROM,
  })
}

export function createCommunicationsDeps(): CommunicationsServiceDeps {
  const env = getServerEnv()
  return {
    repo: new PgCommunicationsRepository(),
    async findPublishedTemplate(templateKey) {
      const template = await getPrismaClient().notificationTemplate.findUnique({
        where: { templateKey, status: "active", channel: "email" },
        select: {
          activeVersionNumber: true,
          versions: {
            where: { status: "published" },
            select: { versionNumber: true, subjectTemplate: true, bodyTemplate: true },
          },
        },
      })
      return (
        template?.versions.find(
          (version) => version.versionNumber === template.activeVersionNumber,
        ) ?? null
      )
    },
    emailSender: createEmailSenderFromEnv(),
    operationsInboxEmail: env.OPERATIONS_INBOX_EMAIL,
  }
}

export function verifyEmailWebhookRequest(input: {
  readonly rawBody: string
  readonly headers: Headers
}): void {
  const env = getServerEnv()
  if (env.RESEND_WEBHOOK_SECRET) {
    verifyResendWebhookSignature({
      rawBody: input.rawBody,
      headers: input.headers,
      secret: env.RESEND_WEBHOOK_SECRET,
    })
    return
  }

  if (env.NODE_ENV === "production" && !isLocalHostname(env.APP_URL)) {
    throw new AuthorizationError(
      "RESEND_WEBHOOK_SECRET is required in production before accepting email webhooks.",
      "webhook_secret_missing",
    )
  }
}

export function verifyAndParseEmailWebhookRequest(input: {
  readonly rawBody: string
  readonly headers: Headers
}): EmailWebhookEventInput {
  verifyEmailWebhookRequest(input)
  return parseResendWebhookPayload(input.rawBody, input.headers)
}
