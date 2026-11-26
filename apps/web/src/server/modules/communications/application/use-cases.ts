import {
  type EmailDeliveryStatus,
  type EmailSendResult,
  type EmailWebhookEventInput,
  type InquiryStatus,
  mapProviderEventToDeliveryStatus,
  normalizeInquiryFields,
  type PublicInquiryRecord,
  redactSensitiveText,
} from "../domain/email"
import type { CommunicationsRepository, EmailSender } from "./ports"

export interface CommunicationsServiceDeps {
  readonly repo: CommunicationsRepository
  readonly emailSender: EmailSender
  readonly operationsInboxEmail: string
}

export interface SubmitPublicInquiryInput {
  readonly name: string
  readonly email: string
  readonly companyName: string
  readonly topic: string
  readonly frequency?: string
  readonly message: string
  readonly requestId: string
}

export async function submitPublicInquiry(
  deps: CommunicationsServiceDeps,
  input: SubmitPublicInquiryInput,
): Promise<PublicInquiryRecord> {
  const normalized = normalizeInquiryFields(input)
  const internalMessageId = `inq-${crypto.randomUUID()}`

  const { inquiry } = await deps.repo.createPublicInquiryWithOutbox({
    ...normalized,
    deliveryInternalMessageId: internalMessageId,
    provider: deps.emailSender.provider,
    providerAccountId: deps.emailSender.providerAccountId,
    recipientEmail: deps.operationsInboxEmail,
    templateName: "public_inquiry_operations",
    requestId: input.requestId,
  })

  return inquiry
}

export interface TransactionalEmailInput {
  readonly to: string
  readonly subject: string
  readonly text: string
  readonly html?: string
  readonly templateName: string
  readonly internalMessageId?: string
}

/**
 * Synchronous transactional delivery used for auth links (keeps one-time URLs out of logs/outbox).
 */
export async function sendTransactionalEmail(
  deps: Pick<CommunicationsServiceDeps, "repo" | "emailSender">,
  input: TransactionalEmailInput,
): Promise<{
  readonly internalMessageId: string
  readonly status: EmailDeliveryStatus
  readonly externalMessageId: string | null
}> {
  const internalMessageId = input.internalMessageId ?? `msg-${crypto.randomUUID()}`
  const recipientEmail = input.to.trim().toLowerCase()

  try {
    const result = await deps.emailSender.send({
      internalMessageId,
      to: recipientEmail,
      subject: input.subject,
      text: input.text,
      html: input.html,
      templateName: input.templateName,
    })

    await deps.repo.recordEmailDelivery({
      internalMessageId,
      provider: result.provider,
      providerAccountId: result.providerAccountId,
      externalMessageId: result.externalMessageId,
      recipientEmail,
      templateName: input.templateName,
      status: result.status,
      lastError: null,
    })

    return {
      internalMessageId,
      status: result.status,
      externalMessageId: result.externalMessageId,
    }
  } catch (error) {
    const safeError = redactSensitiveText(
      error instanceof Error ? error.message : "Email send failed",
    )

    await deps.repo.recordEmailDelivery({
      internalMessageId,
      provider: deps.emailSender.provider,
      providerAccountId: deps.emailSender.providerAccountId,
      externalMessageId: null,
      recipientEmail,
      templateName: input.templateName,
      status: "failed",
      lastError: safeError,
    })

    throw new Error(safeError)
  }
}

export async function processInquiryOutboxEmail(
  deps: CommunicationsServiceDeps,
  payload: {
    readonly inquiryId: string
    readonly internalMessageId: string
  },
): Promise<void> {
  const inquiry = await deps.repo.findInquiryForDispatch(
    payload.inquiryId,
    payload.internalMessageId,
  )
  if (!inquiry) {
    return
  }

  let result: EmailSendResult
  try {
    result = await deps.emailSender.send({
      internalMessageId: payload.internalMessageId,
      to: deps.operationsInboxEmail,
      subject: `[ShipSwift Inquiry] ${inquiry.topic} — ${inquiry.companyName}`,
      text: [
        `New inquiry from ${inquiry.name} (${inquiry.email})`,
        `Company: ${inquiry.companyName}`,
        `Topic: ${inquiry.topic}`,
        `Frequency: ${inquiry.frequency ?? "Not specified"}`,
        "",
        inquiry.message,
      ].join("\n"),
      templateName: "public_inquiry_operations",
    })
  } catch (error) {
    const safeError = redactSensitiveText(
      error instanceof Error ? error.message : "Email dispatch failed",
    )
    const outcome = await deps.repo.markInquiryDeliveryResult({
      inquiryId: inquiry.id,
      deliveryInternalMessageId: payload.internalMessageId,
      inquiryStatus: "failed",
      deliveryStatus: "failed",
      externalMessageId: null,
      errorMessage: safeError,
    })
    if (outcome === "already_handled") return
    throw new Error(safeError)
  }

  await deps.repo.markInquiryDeliveryResult({
    inquiryId: inquiry.id,
    deliveryInternalMessageId: payload.internalMessageId,
    inquiryStatus: "dispatched",
    deliveryStatus: result.status,
    externalMessageId: result.externalMessageId,
    errorMessage: null,
  })
}

export async function listPublicInquiries(
  repo: CommunicationsRepository,
  limit = 50,
  status?: InquiryStatus,
): Promise<readonly PublicInquiryRecord[]> {
  return repo.listInquiries(Math.min(Math.max(limit, 1), 100), status)
}

export async function handleEmailWebhookEvent(
  repo: CommunicationsRepository,
  input: EmailWebhookEventInput,
): Promise<{ readonly duplicate: boolean; readonly deliveryStatus: EmailDeliveryStatus | null }> {
  const deliveryStatus = mapProviderEventToDeliveryStatus(input.eventType)
  return repo.processEmailWebhookEventAtomic({
    provider: input.provider,
    externalEventId: input.externalEventId,
    eventType: input.eventType,
    externalMessageId: input.externalMessageId,
    deliveryStatus,
    reason: input.reason ? redactSensitiveText(input.reason) : null,
    payload: input.payload,
  })
}
