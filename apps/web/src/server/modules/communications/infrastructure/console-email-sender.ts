import type { EmailSender } from "../application/ports"
import type { EmailMessageInput, EmailSendResult } from "../domain/email"

/**
 * Local development/test email adapter. Never logs auth tokens, URLs, or message bodies.
 */
export class ConsoleEmailSender implements EmailSender {
  readonly provider = "console"
  readonly providerAccountId: string
  private readonly onSend?: (message: EmailMessageInput) => void

  constructor(options: {
    readonly fromAddress: string
    readonly onSend?: (message: EmailMessageInput) => void
  }) {
    this.providerAccountId = options.fromAddress
    this.onSend = options.onSend
  }

  async send(message: EmailMessageInput): Promise<EmailSendResult> {
    this.onSend?.(message)

    console.warn(
      JSON.stringify({
        level: "warn",
        message: "Dispatched email via console adapter",
        operation: "communications.email",
        templateName: message.templateName,
        internalMessageId: message.internalMessageId,
        timestamp: new Date().toISOString(),
      }),
    )

    return {
      provider: this.provider,
      providerAccountId: this.providerAccountId,
      externalMessageId: `console-${message.internalMessageId}`,
      status: "accepted",
    }
  }
}
