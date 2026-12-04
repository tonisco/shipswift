import type {
  EmailDeliveryRecord,
  EmailDeliveryStatus,
  EmailMessageInput,
  EmailSendResult,
  InquiryStatus,
  PublicInquiryRecord,
} from "../domain/email"

export interface EmailSender {
  readonly provider: string
  readonly providerAccountId: string
  send(message: EmailMessageInput): Promise<EmailSendResult>
}

export interface CreateInquiryPersistenceInput {
  readonly name: string
  readonly email: string
  readonly companyName: string
  readonly topic: string
  readonly frequency: string | null
  readonly message: string
  readonly deliveryInternalMessageId: string
  readonly provider: string
  readonly providerAccountId: string
  readonly recipientEmail: string
  readonly templateName: string
  readonly requestId: string
}

export interface CommunicationsRepository {
  createPublicInquiryWithOutbox(
    input: CreateInquiryPersistenceInput,
  ): Promise<{ readonly inquiry: PublicInquiryRecord; readonly delivery: EmailDeliveryRecord }>
  findInquiryForDispatch(
    inquiryId: string,
    internalMessageId: string,
  ): Promise<PublicInquiryRecord | null>
  listInquiries(input: {
    readonly limit: number
    readonly status?: InquiryStatus
    readonly cursor?: { readonly createdAt: Date; readonly id: string } | null
  }): Promise<{
    readonly items: readonly PublicInquiryRecord[]
    readonly nextCursor: string | null
  }>
  isEmailSuppressed(email: string): Promise<boolean>
  isCategoryOptedOut(
    email: string,
    category: "shipment_updates" | "billing_updates",
  ): Promise<boolean>
  updateInquiryStatus(
    inquiryId: string,
    input: {
      readonly status: InquiryStatus
      readonly assignedStaffId?: string | null
      readonly resolutionNotes?: string | null
      readonly actorId: string
      readonly requestId: string
    },
  ): Promise<PublicInquiryRecord | null>
  recordEmailDelivery(input: {
    readonly internalMessageId: string
    readonly provider: string
    readonly providerAccountId: string
    readonly externalMessageId: string | null
    readonly recipientEmail: string
    readonly templateName: string
    readonly status: EmailDeliveryStatus
    readonly lastError: string | null
    readonly outboxEventId?: string | null
  }): Promise<EmailDeliveryRecord>
  markInquiryDeliveryResult(input: {
    readonly inquiryId: string
    readonly deliveryInternalMessageId: string
    readonly inquiryStatus: "dispatched" | "failed"
    readonly deliveryStatus: "accepted" | "failed" | "suppressed"
    readonly externalMessageId?: string | null
    readonly errorMessage?: string | null
  }): Promise<"recorded" | "already_handled">
  processEmailWebhookEventAtomic(input: {
    readonly provider: string
    readonly externalEventId: string
    readonly eventType: string
    readonly externalMessageId: string | null
    readonly deliveryStatus: EmailDeliveryStatus | null
    readonly reason: string | null
    readonly payload: Record<string, unknown>
  }): Promise<{ readonly duplicate: boolean; readonly deliveryStatus: EmailDeliveryStatus | null }>
}
