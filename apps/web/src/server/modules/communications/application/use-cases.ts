import { formatMinorAmount } from "../../../../contracts/money"
import { renderNotificationTemplate } from "../../admin/domain/admin"
import { NotFoundError, ValidationError } from "../../identity/domain/errors"
import {
  type EmailCategory,
  type EmailDeliveryStatus,
  type EmailSendResult,
  type EmailWebhookEventInput,
  type InquiryStatus,
  mapProviderEventToDeliveryStatus,
  normalizeInquiryFields,
  type PublicInquiryRecord,
  redactSensitiveText,
  renderTransactionalEmailHtml,
  shouldAdvanceEmailDeliveryStatus,
} from "../domain/email"
import type { CommunicationsRepository, EmailSender } from "./ports"

export interface CommunicationsServiceDeps {
  readonly repo: CommunicationsRepository
  readonly emailSender: EmailSender
  readonly operationsInboxEmail: string
  readonly findPublishedTemplate?: (
    key: string,
  ) => Promise<{ subjectTemplate: string; bodyTemplate: string } | null>
}

async function publishedCopy(
  deps: CommunicationsServiceDeps,
  key: string,
  variables: Record<string, string>,
) {
  const template = await deps.findPublishedTemplate?.(key)
  if (!template) return {}
  const rendered = renderNotificationTemplate({ ...template, variables })
  if (
    rendered.missingVariables.length ||
    !rendered.subject.trim() ||
    !rendered.body.trim() ||
    /[\r\n]/.test(rendered.subject)
  )
    return {}
  return { subject: rendered.subject, text: rendered.body }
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
  readonly category?: EmailCategory
}

/**
 * Synchronous transactional delivery used for auth links (keeps one-time URLs out of logs/outbox).
 * Enforces durable email suppression and user notification preferences before provider dispatch.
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
  const html =
    input.html ?? renderTransactionalEmailHtml({ subject: input.subject, text: input.text })

  const suppressed = await deps.repo.isEmailSuppressed(recipientEmail)
  const optedOut =
    !suppressed && (input.category === "shipment_updates" || input.category === "billing_updates")
      ? await deps.repo.isCategoryOptedOut(recipientEmail, input.category)
      : false

  if (suppressed || optedOut) {
    await deps.repo.recordEmailDelivery({
      internalMessageId,
      provider: deps.emailSender.provider,
      providerAccountId: deps.emailSender.providerAccountId,
      externalMessageId: null,
      recipientEmail,
      templateName: input.templateName,
      status: "suppressed",
      lastError: suppressed
        ? "Suppressed due to prior bounce or complaint."
        : `Recipient opted out of ${input.category} emails.`,
    })
    return {
      internalMessageId,
      status: "suppressed",
      externalMessageId: null,
    }
  }

  try {
    const result = await deps.emailSender.send({
      internalMessageId,
      to: recipientEmail,
      subject: input.subject,
      text: input.text,
      html,
      templateName: input.templateName,
    })

    const recorded = await deps.repo.recordEmailDelivery({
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
      status: recorded.status,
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

  const inboxEmail = deps.operationsInboxEmail.trim().toLowerCase()
  if (await deps.repo.isEmailSuppressed(inboxEmail)) {
    await deps.repo.markInquiryDeliveryResult({
      inquiryId: inquiry.id,
      deliveryInternalMessageId: payload.internalMessageId,
      inquiryStatus: "failed",
      deliveryStatus: "suppressed",
      externalMessageId: null,
      errorMessage: "Operations inbox address is suppressed due to prior bounce or complaint.",
    })
    return
  }

  const subject = `[ShipSwift Inquiry] ${inquiry.topic} — ${inquiry.companyName}`
  const text = [
    `New inquiry from ${inquiry.name} (${inquiry.email})`,
    `Company: ${inquiry.companyName}`,
    `Topic: ${inquiry.topic}`,
    `Frequency: ${inquiry.frequency ?? "Not specified"}`,
    "",
    inquiry.message,
  ].join("\n")

  let result: EmailSendResult
  try {
    result = await deps.emailSender.send({
      internalMessageId: payload.internalMessageId,
      to: inboxEmail,
      subject,
      text,
      html: renderTransactionalEmailHtml({ subject, text }),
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

function decodeInquiryCursor(rawCursor: string): { readonly createdAt: Date; readonly id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(rawCursor, "base64url").toString("utf8")) as {
      createdAt?: string
      id?: string
    }
    if (!parsed || typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      throw new Error("Invalid cursor structure")
    }
    const createdAt = new Date(parsed.createdAt)
    if (Number.isNaN(createdAt.getTime()) || parsed.id.length === 0) {
      throw new Error("Invalid cursor date")
    }
    return { createdAt, id: parsed.id }
  } catch {
    throw new ValidationError("Invalid pagination cursor.")
  }
}

export async function listPublicInquiries(
  repo: CommunicationsRepository,
  options:
    | number
    | {
        readonly limit?: number
        readonly status?: InquiryStatus
        readonly cursor?: string | null
      } = {},
  legacyStatus?: InquiryStatus,
): Promise<{
  readonly items: readonly PublicInquiryRecord[]
  readonly nextCursor: string | null
}> {
  const normalized =
    typeof options === "number" ? { limit: options, status: legacyStatus, cursor: null } : options
  const limit = Math.min(Math.max(normalized.limit ?? 50, 1), 100)
  const cursor = normalized.cursor ? decodeInquiryCursor(normalized.cursor) : null
  return repo.listInquiries({
    limit,
    status: normalized.status,
    cursor,
  })
}

export async function updatePublicInquiryStatusForStaff(
  repo: CommunicationsRepository,
  input: {
    readonly inquiryId: string
    readonly status: InquiryStatus
    readonly resolutionNotes?: string | null
    readonly actorId: string
    readonly requestId: string
  },
): Promise<PublicInquiryRecord> {
  const updated = await repo.updateInquiryStatus(input.inquiryId, {
    status: input.status,
    assignedStaffId: input.actorId,
    resolutionNotes: input.resolutionNotes,
    actorId: input.actorId,
    requestId: input.requestId,
  })
  if (!updated) {
    throw new NotFoundError("Public inquiry not found.")
  }
  return updated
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

export async function processQuoteNotificationOutboxEvent(
  deps: CommunicationsServiceDeps,
  event: {
    readonly eventId: string
    readonly eventType: string
    readonly payload: Record<string, unknown>
  },
): Promise<void> {
  const internalMessageId = `quote-${event.eventId}`
  const reference = typeof event.payload.reference === "string" ? event.payload.reference : "Quote"

  if (event.eventType === "quotes.notify_quote_submitted") {
    const origin = typeof event.payload.origin === "string" ? event.payload.origin : ""
    const destination =
      typeof event.payload.destination === "string" ? event.payload.destination : ""
    const service = typeof event.payload.service === "string" ? event.payload.service : "Freight"
    const companyLabel =
      typeof event.payload.companyLabel === "string" ? event.payload.companyLabel : "Customer"

    await sendTransactionalEmail(deps, {
      internalMessageId,
      to: deps.operationsInboxEmail,
      subject: `[ShipSwift Quote] New request ${reference} from ${companyLabel}`,
      text: [
        `A new quote request (${reference}) is ready for operations review.`,
        `Company: ${companyLabel}`,
        `Route: ${origin} -> ${destination}`,
        `Service: ${service}`,
      ].join("\n"),
      templateName: "quote_submitted_operations",
      category: "quote",
    })
    return
  }

  if (event.eventType === "quotes.notify_quote_issued") {
    const customerEmail =
      typeof event.payload.customerEmail === "string" ? event.payload.customerEmail : null
    if (!customerEmail) {
      return
    }
    const versionNumber =
      typeof event.payload.versionNumber === "number" ? event.payload.versionNumber : 1
    const currency = typeof event.payload.currency === "string" ? event.payload.currency : "USD"
    const totalAmountMinor =
      typeof event.payload.totalAmountMinor === "number" ? event.payload.totalAmountMinor : 0
    const formattedTotal = formatMinorAmount(currency, totalAmountMinor)

    await sendTransactionalEmail(deps, {
      internalMessageId,
      to: customerEmail,
      subject: `Your ShipSwift quote offer ${reference} (v${versionNumber}) is ready`,
      text: [
        `Quote ${reference} version ${versionNumber} has been issued.`,
        `Offered total: ${formattedTotal}`,
        "Sign in to your ShipSwift workspace to review the itemized charges and accept before expiry.",
      ].join("\n"),
      ...(await publishedCopy(deps, "quote.issued", {
        quoteReference: reference,
        customerName: String(event.payload.companyName ?? "Customer"),
        totalAmount: formattedTotal,
        ...(typeof event.payload.origin === "string" ? { origin: event.payload.origin } : {}),
        ...(typeof event.payload.destination === "string"
          ? { destination: event.payload.destination }
          : {}),
      })),
      templateName: "quote_issued_customer",
      category: "quote",
    })
    return
  }

  if (event.eventType === "quotes.notify_quote_accepted") {
    const quoteReference =
      typeof event.payload.quoteReference === "string" ? event.payload.quoteReference : reference
    const bookingReference =
      typeof event.payload.bookingReference === "string"
        ? event.payload.bookingReference
        : "Pending"
    const currency = typeof event.payload.currency === "string" ? event.payload.currency : "USD"
    const agreedSellingMinor =
      typeof event.payload.agreedSellingMinor === "number" ? event.payload.agreedSellingMinor : 0

    await sendTransactionalEmail(deps, {
      internalMessageId,
      to: deps.operationsInboxEmail,
      subject: `[ShipSwift Booking Request] ${bookingReference} from ${quoteReference}`,
      text: [
        `Customer accepted quote ${quoteReference}.`,
        `Booking request ${bookingReference} created with status awaiting_carrier_confirmation.`,
        `Agreed selling total: ${formatMinorAmount(currency, agreedSellingMinor)}`,
      ].join("\n"),
      templateName: "quote_accepted_operations",
      category: "quote",
    })
  }
}

const FULFILMENT_EMAIL_MESSAGES: Record<
  string,
  (payload: Record<string, unknown>) => {
    readonly subject: string
    readonly lines: readonly string[]
    readonly templateName: string
  }
> = {
  "fulfilment.notify_booking_confirmed": (p) => ({
    subject: `Booking ${String(p.bookingReference ?? "")} confirmed — Shipment ${String(p.shipmentReference ?? "")}`,
    lines: [
      `Carrier confirmed booking ${String(p.bookingReference ?? "")}.`,
      `Shipment reference: ${String(p.shipmentReference ?? "")}`,
      `Carrier reference: ${String(p.carrierReference ?? "")}`,
    ],
    templateName: "booking_confirmed_customer",
  }),
  "fulfilment.notify_booking_rejected": (p) => ({
    subject: `Booking ${String(p.bookingReference ?? "")} could not be confirmed`,
    lines: [
      `Booking ${String(p.bookingReference ?? "")} was rejected during carrier confirmation.`,
      `Reason: ${String(p.reason ?? "See workspace for details.")}`,
    ],
    templateName: "booking_rejected_customer",
  }),
  "fulfilment.notify_intake_rejected": (p) => ({
    subject: `Origin intake discrepancy on shipment ${String(p.shipmentReference ?? "")}`,
    lines: [
      `Cargo invoice ${String(p.cargoInvoiceReference ?? "")} was rejected at origin intake.`,
      `Declared cartons: ${String(p.expectedCartons ?? "")} · Observed cartons: ${String(p.observedCartons ?? "")}`,
      `Reason: ${String(p.reason ?? "See workspace to submit a replacement cargo invoice.")}`,
    ],
    templateName: "intake_rejected_customer",
  }),
  "fulfilment.notify_shipment_milestone": (p) => ({
    subject: `Shipment ${String(p.shipmentReference ?? "")} update: ${String(p.title ?? "")}`,
    lines: [
      `Shipment ${String(p.shipmentReference ?? "")} reached milestone: ${String(p.title ?? "")}.`,
      `Status: ${String(p.status ?? "")}`,
      ...(typeof p.location === "string" && p.location ? [`Location: ${p.location}`] : []),
    ],
    templateName: "shipment_milestone_customer",
  }),
  "fulfilment.notify_delivery_recorded": (p) => ({
    subject:
      p.outcome === "delivered"
        ? `Shipment ${String(p.shipmentReference ?? "")} delivered`
        : `Delivery exception on shipment ${String(p.shipmentReference ?? "")}`,
    lines: [
      `Received by: ${String(p.receivedByName ?? "")}`,
      `Observed packages: ${String(p.observedPackages ?? "")} of ${String(p.expectedPackages ?? "")}`,
      `Condition: ${String(p.condition ?? "")}`,
    ],
    templateName: "delivery_recorded_customer",
  }),
  "fulfilment.notify_booking_change_decided": (p) => ({
    subject: `Booking ${String(p.type ?? "change")} ${String(p.decision ?? "")} (${String(p.bookingReference ?? "")})`,
    lines: [
      `Request ${String(p.changeRequestReference ?? "")} was ${String(p.decision ?? "")}.`,
      `Decision reason: ${String(p.decisionReason ?? "")}`,
      ...(typeof p.carrierOutcome === "string" && p.carrierOutcome
        ? [`Carrier outcome: ${p.carrierOutcome}`]
        : []),
    ],
    templateName: "booking_change_decided_customer",
  }),
}

export async function processFulfilmentNotificationOutboxEvent(
  deps: CommunicationsServiceDeps,
  event: {
    readonly eventId: string
    readonly eventType: string
    readonly payload: Record<string, unknown>
  },
): Promise<void> {
  const customerEmail =
    typeof event.payload.customerEmail === "string" ? event.payload.customerEmail : null
  if (!customerEmail) {
    return
  }

  const templateBuilder = FULFILMENT_EMAIL_MESSAGES[event.eventType]
  if (!templateBuilder) {
    return
  }

  const message = templateBuilder(event.payload)
  await sendTransactionalEmail(deps, {
    internalMessageId: `fulfil-${event.eventId}`,
    to: customerEmail,
    subject: message.subject,
    text: message.lines.join("\n"),
    templateName: message.templateName,
    ...(event.eventType === "fulfilment.notify_booking_confirmed"
      ? await publishedCopy(deps, "booking.confirmed", {
          customerName: String(event.payload.companyName ?? "Customer"),
          bookingReference: String(event.payload.bookingReference ?? ""),
          shipmentReference: String(event.payload.shipmentReference ?? ""),
        })
      : await publishedCopy(deps, event.eventType, {
          customerName: String(event.payload.companyName ?? "Customer"),
          bookingReference: String(event.payload.bookingReference ?? ""),
          shipmentReference: String(event.payload.shipmentReference ?? ""),
          status: String(event.payload.status ?? event.payload.outcome ?? ""),
          decision: String(event.payload.decision ?? ""),
          decisionReason: String(event.payload.decisionReason ?? ""),
        })),
    category: "shipment_updates",
  })
}

const BILLING_DOCUMENT_EMAIL_MESSAGES: Readonly<
  Record<
    string,
    (payload: Record<string, unknown>) => {
      readonly subject: string
      readonly lines: readonly string[]
      readonly templateName: string
      readonly category: EmailCategory
    }
  >
> = {
  "documents.notify_document_quarantined": (p) => ({
    subject: `Document quarantined: ${String(p.documentReference ?? "")}`,
    lines: [
      `Document ${String(p.title ?? p.documentReference ?? "")} was quarantined during security scan.`,
      `Status: ${String(p.scanStatus ?? "quarantined")}`,
      `Details: ${String(p.scanSummary ?? "Upload a clean replacement file.")}`,
    ],
    templateName: "document_quarantined_customer",
    category: "shipment_updates",
  }),
  "documents.notify_document_reviewed": (p) => ({
    subject: `Document review update: ${String(p.documentReference ?? "")}`,
    lines: [
      `Document ${String(p.title ?? p.documentReference ?? "")} review status: ${String(p.reviewStatus ?? "")}.`,
      ...(typeof p.reviewNote === "string" && p.reviewNote ? [`Note: ${p.reviewNote}`] : []),
    ],
    templateName: "document_reviewed_customer",
    category: "shipment_updates",
  }),
  "billing.notify_invoice_issued": (p) => ({
    subject: `Invoice ${String(p.invoiceNumber ?? "")} issued`,
    lines: [
      `Invoice ${String(p.invoiceNumber ?? "")} has been issued for ${String(p.companyName ?? "your account")}.`,
      `Total: ${formatMinorAmount(String(p.currency ?? "USD"), Number(p.totalMinor ?? 0))}`,
    ],
    templateName: "invoice_issued_customer",
    category: "billing_updates",
  }),
  "billing.notify_settlement_recorded": (p) => ({
    subject: `Payment receipt ${String(p.receiptReference ?? "")} recorded`,
    lines: [
      `Settlement recorded for invoice ${String(p.invoiceNumber ?? "")}.`,
      `Amount settled: ${formatMinorAmount(String(p.currency ?? "USD"), Number(p.amountMinor ?? 0))}`,
      `Remaining balance: ${formatMinorAmount(String(p.currency ?? "USD"), Number(p.remainingBalanceMinor ?? 0))}`,
    ],
    templateName: "settlement_recorded_customer",
    category: "billing_updates",
  }),
  "payments.notify_payment_succeeded": (p) => ({
    subject: `Online payment confirmed for ${String(p.invoiceNumber ?? "")}`,
    lines: [
      `Your online payment (${String(p.paymentReference ?? "")}) for invoice ${String(p.invoiceNumber ?? "")} succeeded.`,
      `Amount captured: ${formatMinorAmount(String(p.currency ?? "USD"), Number(p.amountMinor ?? 0))}.`,
      `Receipt reference: ${String(p.receiptReference ?? "")}.`,
      `Remaining balance: ${formatMinorAmount(String(p.currency ?? "USD"), Number(p.remainingBalanceMinor ?? 0))}.`,
    ],
    templateName: "payment_succeeded_customer",
    category: "billing_updates",
  }),
  "payments.notify_payment_failed": (p) => ({
    subject: `Online payment failed for ${String(p.invoiceNumber ?? "")}`,
    lines: [
      `Online payment attempt ${String(p.paymentReference ?? "")} for invoice ${String(p.invoiceNumber ?? "")} did not complete.`,
      ...(typeof p.failureMessage === "string" && p.failureMessage
        ? [`Reason: ${p.failureMessage}`]
        : []),
    ],
    templateName: "payment_failed_customer",
    category: "billing_updates",
  }),
  "payments.notify_refund_updated": (p) => ({
    subject: `Refund ${String(p.refundReference ?? "")} update (${String(p.status ?? "")})`,
    lines: [
      `Refund ${String(p.refundReference ?? "")} for invoice ${String(p.invoiceNumber ?? "")} is now ${String(p.status ?? "")}.`,
      ...(typeof p.amountMinor === "number"
        ? [`Amount: ${formatMinorAmount(String(p.currency ?? "USD"), Number(p.amountMinor))}.`]
        : []),
      ...(typeof p.decisionNote === "string" && p.decisionNote ? [`Note: ${p.decisionNote}`] : []),
      ...(typeof p.failureMessage === "string" && p.failureMessage
        ? [`Reason: ${p.failureMessage}`]
        : []),
    ],
    templateName: "refund_updated_customer",
    category: "billing_updates",
  }),
  "billing.notify_claim_updated": (p) => ({
    subject: `Claim ${String(p.claimReference ?? "")} update: ${String(p.status ?? "")}`,
    lines: [
      `Claim ${String(p.claimReference ?? "")} status is now ${String(p.status ?? "")}.`,
      ...(typeof p.decisionReason === "string" && p.decisionReason
        ? [`Details: ${p.decisionReason}`]
        : []),
    ],
    templateName: "claim_updated_customer",
    category: "billing_updates",
  }),
  "billing.notify_dispute_decided": (p) => ({
    subject: `Invoice dispute ${String(p.disputeReference ?? "")} update`,
    lines: [
      `Dispute ${String(p.disputeReference ?? "")} status: ${String(p.status ?? "")}.`,
      ...(typeof p.decisionNote === "string" && p.decisionNote ? [`Note: ${p.decisionNote}`] : []),
    ],
    templateName: "invoice_dispute_decided_customer",
    category: "billing_updates",
  }),
  "support.notify_ticket_created": (p) => ({
    subject: `Support ticket opened: ${String(p.reference ?? "")}`,
    lines: [
      `Support ticket ${String(p.reference ?? "")} has been opened: ${String(p.subject ?? "")}.`,
    ],
    templateName: "support_ticket_created_customer",
    category: "shipment_updates",
  }),
  "support.notify_ticket_updated": (p) => ({
    subject: `Support ticket ${String(p.reference ?? "")} updated`,
    lines: [
      `Support ticket ${String(p.reference ?? "")} (${String(p.subject ?? "")}) was updated.`,
      ...(typeof p.status === "string" && p.status ? [`Status: ${p.status}`] : []),
    ],
    templateName: "support_ticket_updated_customer",
    category: "shipment_updates",
  }),
}

export function isBillingAndDocumentOutboxEventType(eventType: string): boolean {
  return Object.hasOwn(BILLING_DOCUMENT_EMAIL_MESSAGES, eventType)
}

export async function processBillingAndDocumentOutboxEvent(
  deps: CommunicationsServiceDeps,
  event: {
    readonly eventId: string
    readonly eventType: string
    readonly payload: Record<string, unknown>
  },
): Promise<void> {
  const customerEmail =
    typeof event.payload.customerEmail === "string"
      ? event.payload.customerEmail
      : typeof event.payload.recipientEmail === "string"
        ? event.payload.recipientEmail
        : null
  if (!customerEmail) {
    return
  }

  const templateBuilder = BILLING_DOCUMENT_EMAIL_MESSAGES[event.eventType]
  if (!templateBuilder) {
    return
  }

  const message = templateBuilder(event.payload)
  const stringVars: Record<string, string> = {}
  for (const [key, value] of Object.entries(event.payload)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      stringVars[key] = String(value)
    }
  }
  await sendTransactionalEmail(deps, {
    internalMessageId: `billing-doc-${event.eventId}`,
    to: customerEmail,
    subject: message.subject,
    text: message.lines.join("\n"),
    templateName: message.templateName,
    ...(await publishedCopy(deps, event.eventType, stringVars)),
    category: message.category,
  })
}

export { shouldAdvanceEmailDeliveryStatus }
