import { Resend } from "resend"

import type { EmailSender } from "../application/ports"
import type { EmailMessageInput, EmailSendResult } from "../domain/email"

export class ResendEmailSender implements EmailSender {
  readonly provider = "resend"
  readonly providerAccountId: string
  private readonly resend: Resend
  private readonly fromAddress: string

  constructor(options: {
    readonly apiKey: string
    readonly fromAddress: string
    readonly providerAccountId?: string
  }) {
    this.resend = new Resend(options.apiKey)
    this.fromAddress = options.fromAddress
    this.providerAccountId = options.providerAccountId ?? options.fromAddress
  }

  async send(message: EmailMessageInput): Promise<EmailSendResult> {
    const { data, error } = await this.resend.emails.send(
      {
        from: this.fromAddress,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      },
      {
        idempotencyKey: message.internalMessageId,
      },
    )

    if (error || !data?.id) {
      throw new Error(error?.message ?? "Resend did not return an external message ID.")
    }

    return {
      provider: this.provider,
      providerAccountId: this.providerAccountId,
      externalMessageId: data.id,
      status: "accepted",
    }
  }
}
