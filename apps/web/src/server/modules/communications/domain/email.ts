export type EmailDeliveryStatus =
  "queued" | "accepted" | "delivered" | "bounced" | "complained" | "failed" | "suppressed"

export type InquiryStatus = "received" | "queued" | "dispatched" | "failed" | "resolved"

export type EmailCategory =
  "transactional_auth" | "inquiry" | "quote" | "shipment_updates" | "billing_updates"

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

/**
 * Renders application-owned HTML email markup from subject and plain-text paragraphs.
 */
export function renderTransactionalEmailHtml(input: {
  readonly subject: string
  readonly text: string
}): string {
  const safeSubject = escapeHtml(input.subject)
  const paragraphs = input.text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n").map(escapeHtml).join("<br />")
      return `<p style="margin:0 0 14px 0;color:#142d40;font-size:14px;line-height:1.6;">${lines}</p>`
    })
    .join("")

  return [
    "<!doctype html>",
    '<html lang="en">',
    '<body style="margin:0;padding:24px;background:#f3f6f8;font-family:Arial,sans-serif;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e9ed;border-radius:12px;overflow:hidden;">',
    '<div style="background:#0b2132;padding:18px 24px;color:#ffffff;font-weight:700;font-size:16px;">ShipSwift</div>',
    `<div style="padding:24px;"><h1 style="margin:0 0 16px 0;color:#102b40;font-size:18px;line-height:1.35;">${safeSubject}</h1>${paragraphs}</div>`,
    '<div style="padding:14px 24px;background:#f3f6f8;color:#596a78;font-size:12px;">Automated notification from ShipSwift.</div>',
    "</div>",
    "</body>",
    "</html>",
  ].join("")
}

export interface EmailMessageInput {
  readonly internalMessageId: string
  readonly to: string
  readonly subject: string
  readonly text: string
  readonly html?: string
  readonly templateName: string
  readonly outboxEventId?: string
}

export interface EmailSendResult {
  readonly provider: string
  readonly providerAccountId: string
  readonly externalMessageId: string | null
  readonly status: "accepted" | "suppressed"
}

export function needsInquiryDispatch(
  status: EmailDeliveryStatus,
  externalMessageId: string | null,
) {
  return status === "queued" || (status === "failed" && externalMessageId === null)
}

export interface PublicInquiryRecord {
  readonly id: string
  readonly name: string
  readonly email: string
  readonly companyName: string
  readonly topic: string
  readonly frequency: string | null
  readonly message: string
  readonly status: InquiryStatus
  readonly assignedStaffId: string | null
  readonly resolutionNotes: string | null
  readonly outboxEventId: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface EmailDeliveryRecord {
  readonly id: string
  readonly internalMessageId: string
  readonly provider: string
  readonly providerAccountId: string
  readonly externalMessageId: string | null
  readonly recipientEmail: string
  readonly templateName: string
  readonly status: EmailDeliveryStatus
  readonly lastError: string | null
  readonly outboxEventId: string | null
  readonly createdAt: Date
}

export const COMMUNICATIONS_EVENT_TYPES = {
  SEND_INQUIRY_NOTIFICATION: "communications.send_inquiry_notification",
} as const

export interface EmailWebhookEventInput {
  readonly provider: string
  readonly externalEventId: string
  readonly eventType: string
  readonly externalMessageId: string | null
  readonly reason?: string | null
  readonly payload: Record<string, unknown>
}

export function mapProviderEventToDeliveryStatus(eventType: string): EmailDeliveryStatus | null {
  switch (eventType) {
    case "email.delivered":
      return "delivered"
    case "email.bounced":
      return "bounced"
    case "email.complained":
      return "complained"
    case "email.failed":
      return "failed"
    case "email.sent":
    case "email.delivery_delayed":
      return "accepted"
    default:
      return null
  }
}

export function getEmailDeliveryStatusRank(status: EmailDeliveryStatus): number {
  switch (status) {
    case "queued":
      return 0
    case "accepted":
      return 1
    case "delivered":
      return 2
    case "bounced":
    case "complained":
    case "failed":
    case "suppressed":
      return 3
  }
}

/**
 * Ensures out-of-order callbacks (e.g. delayed email.sent after delivered/bounced) never regress final status.
 */
export function shouldAdvanceEmailDeliveryStatus(
  current: EmailDeliveryStatus,
  next: EmailDeliveryStatus,
): boolean {
  return getEmailDeliveryStatusRank(next) > getEmailDeliveryStatusRank(current)
}

/**
 * Redacts query secrets/tokens from URLs before error messages or logs are persisted.
 */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/([?&](?:token|code|secret|password|key)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
}

export function normalizeInquiryFields(input: {
  readonly name: string
  readonly email: string
  readonly companyName: string
  readonly topic: string
  readonly frequency?: string
  readonly message: string
}) {
  return {
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    companyName: input.companyName.trim(),
    topic: input.topic.trim(),
    frequency: input.frequency?.trim() || null,
    message: input.message.trim(),
  }
}
