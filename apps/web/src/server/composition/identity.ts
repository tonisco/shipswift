import { BetterAuthReauthenticator } from "../auth/reauth"
import { getServerEnv } from "../config/env"
import { sendTransactionalEmail } from "../modules/communications/application/use-cases"
import {
  type IdentityReauthenticator,
  type IdentityRepository,
  type InvitationNotifier,
  type RateLimiter,
} from "../modules/identity/application/ports"
import { PrismaIdentityRepository } from "../modules/identity/infrastructure/prisma-identity-repository"
import { PgRateLimiter } from "../modules/identity/infrastructure/prisma-rate-limiter"
import { createCommunicationsDeps } from "./communications"

export function createIdentityRepo(): IdentityRepository {
  return new PrismaIdentityRepository()
}

export function createIdentityReauthenticator(): IdentityReauthenticator {
  return new BetterAuthReauthenticator()
}

export function createRateLimiter(): RateLimiter {
  return new PgRateLimiter()
}

export function createInvitationNotifier(): InvitationNotifier {
  const env = getServerEnv()
  const communications = createCommunicationsDeps()

  return {
    async sendInvitationEmail(input) {
      const acceptUrl = `${env.APP_URL.replace(/\/+$/, "")}/accept-invitation?invite=${encodeURIComponent(input.rawToken)}`
      await sendTransactionalEmail(communications, {
        to: input.recipientEmail,
        subject: `Invitation to join ${input.companyName} on ShipSwift`,
        text: [
          `Hello ${input.recipientName || input.recipientEmail},`,
          "",
          `You have been invited to join ${input.companyName} on ShipSwift as ${input.role === "customer_admin" ? "Company Administrator" : "Team Member"}.`,
          `Review or accept your invitation: ${acceptUrl}`,
          `This invitation expires on ${input.expiresAt.toISOString()}.`,
        ].join("\n"),
        templateName: "team_invitation",
      })
    },
    async sendDeletionConfirmationEmail(input) {
      await sendTransactionalEmail(communications, {
        to: input.recipientEmail,
        subject: "ShipSwift account deletion update",
        text: [
          `Your ShipSwift account deletion request status: ${input.status}.`,
          "",
          input.retainedSummary,
        ].join("\n"),
        templateName: "account_deletion_notice",
      })
    },
  }
}
