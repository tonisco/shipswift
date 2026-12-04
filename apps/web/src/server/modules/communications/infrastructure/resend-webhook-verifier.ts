import { createHmac, timingSafeEqual } from "node:crypto"

import { z } from "zod"

import { UnauthenticatedError, ValidationError } from "../../identity/domain/errors"
import type { EmailWebhookEventInput } from "../domain/email"

const MAX_WEBHOOK_TOLERANCE_SECONDS = 5 * 60

const resendWebhookPayloadSchema = z.object({
  type: z.string().trim().min(1),
  created_at: z.string().optional(),
  data: z
    .object({
      email_id: z.string().trim().min(1).optional(),
      id: z.string().trim().min(1).optional(),
      reason: z.string().optional(),
      bounce: z
        .object({
          message: z.string().optional(),
          type: z.string().optional(),
        })
        .optional(),
    })
    .passthrough()
    .optional(),
})

function decodeSvixSecret(secret: string): Buffer {
  const normalized = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret
  return Buffer.from(normalized, "base64")
}

/**
 * Verifies Resend / Svix HMAC-SHA256 webhook signatures (`svix-id`, `svix-timestamp`, `svix-signature`).
 */
export function verifyResendWebhookSignature(input: {
  readonly rawBody: string
  readonly headers: Headers
  readonly secret: string
  readonly nowMs?: number
}): void {
  const svixId = input.headers.get("svix-id")
  const svixTimestamp = input.headers.get("svix-timestamp")
  const svixSignature = input.headers.get("svix-signature")

  if (!svixId || !svixTimestamp || !svixSignature) {
    throw new UnauthenticatedError(
      "Missing webhook signature headers.",
      "invalid_webhook_signature",
    )
  }

  const timestampSeconds = Number(svixTimestamp)
  if (!Number.isFinite(timestampSeconds)) {
    throw new UnauthenticatedError("Invalid webhook timestamp header.", "invalid_webhook_signature")
  }

  const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000)
  if (Math.abs(nowSeconds - timestampSeconds) > MAX_WEBHOOK_TOLERANCE_SECONDS) {
    throw new UnauthenticatedError("Expired webhook timestamp.", "invalid_webhook_signature")
  }

  const signedContent = `${svixId}.${svixTimestamp}.${input.rawBody}`
  const expectedDigest = createHmac("sha256", decodeSvixSecret(input.secret))
    .update(signedContent, "utf8")
    .digest("base64")

  const expectedBuffer = Buffer.from(expectedDigest, "utf8")
  const candidateSignatures = svixSignature
    .split(" ")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [version, sig] = entry.split(",")
      return version === "v1" && sig ? sig : null
    })
    .filter((sig): sig is string => sig !== null)

  const matched = candidateSignatures.some((candidate) => {
    const candidateBuffer = Buffer.from(candidate, "utf8")
    if (candidateBuffer.length !== expectedBuffer.length) {
      return false
    }
    return timingSafeEqual(candidateBuffer, expectedBuffer)
  })

  if (!matched) {
    throw new UnauthenticatedError(
      "Webhook signature verification failed.",
      "invalid_webhook_signature",
    )
  }
}

export function parseResendWebhookPayload(
  rawBody: string,
  headers: Headers,
): EmailWebhookEventInput {
  let rawJson: unknown
  try {
    rawJson = JSON.parse(rawBody)
  } catch {
    throw new ValidationError("Webhook payload must be valid JSON.")
  }

  const parsed = resendWebhookPayloadSchema.safeParse(rawJson)
  if (!parsed.success) {
    throw new ValidationError("Invalid email webhook payload shape.")
  }

  const payload = parsed.data
  const svixId = headers.get("svix-id")?.trim()
  const externalMessageId = payload.data?.email_id ?? payload.data?.id ?? null
  const externalEventId =
    svixId || `${payload.type}:${externalMessageId ?? "unknown"}:${payload.created_at ?? "na"}`
  const reason = payload.data?.bounce?.message ?? payload.data?.reason ?? null

  return {
    provider: "resend",
    externalEventId,
    eventType: payload.type,
    externalMessageId,
    reason,
    payload: rawJson as Record<string, unknown>,
  }
}
