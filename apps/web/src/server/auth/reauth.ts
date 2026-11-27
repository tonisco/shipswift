import { verifyPassword } from "better-auth/crypto"

import { getPrismaClient } from "../infrastructure/prisma"
import type {
  FreshIdentityProof,
  IdentityReauthenticator,
} from "../modules/identity/application/ports"
import type { ActorSessionContext } from "../modules/identity/domain/access"
import { AuthorizationError } from "../modules/identity/domain/errors"
import { getAuth } from "./config"

const RECENT_OAUTH_REAUTH_WINDOW_MS = 5 * 60 * 1000

/**
 * Verifies fresh identity proof (current password, authenticator TOTP code, or a recent
 * passwordless OAuth sign-in within the reauthentication window) via Better Auth primitives.
 */
export class BetterAuthReauthenticator implements IdentityReauthenticator {
  async assertFreshIdentity(input: {
    readonly actor: ActorSessionContext
    readonly proof: FreshIdentityProof
    readonly requestHeaders?: Headers
  }): Promise<void> {
    const prisma = getPrismaClient()
    const [credentialAccount, sessionRecord] = await Promise.all([
      prisma.account.findFirst({
        where: { userId: input.actor.userId, providerId: "credential" },
        select: { password: true },
      }),
      prisma.session.findUnique({
        where: { id: input.actor.sessionId },
        select: { createdAt: true },
      }),
    ])

    const totpCode = input.proof.totpCode?.trim()
    const currentPassword = input.proof.currentPassword

    if (totpCode) {
      if (!input.actor.twoFactorEnabled) {
        throw new AuthorizationError(
          "Two-factor authentication is not enabled on this account; verify with your current password.",
          "reverification_failed",
        )
      }
      if (!input.requestHeaders) {
        throw new AuthorizationError(
          "Authenticator verification requires an active request session.",
          "reverification_failed",
        )
      }

      try {
        await getAuth().api.verifyTOTP({
          body: { code: totpCode },
          headers: input.requestHeaders,
        })
        return
      } catch {
        throw new AuthorizationError(
          "Invalid authenticator verification code.",
          "reverification_failed",
        )
      }
    }

    if (currentPassword && currentPassword.length > 0) {
      if (!credentialAccount?.password) {
        throw new AuthorizationError(
          "This account has no password set; verify using your authenticator code or a fresh sign-in.",
          "reverification_failed",
        )
      }

      const validPassword = await verifyPassword({
        hash: credentialAccount.password,
        password: currentPassword,
      })

      if (!validPassword) {
        throw new AuthorizationError(
          "Current password verification failed.",
          "reverification_failed",
        )
      }
      return
    }

    if (credentialAccount?.password || input.actor.twoFactorEnabled) {
      throw new AuthorizationError(
        "Reverify your identity with your current password or 6-digit authenticator code before completing this action.",
        "reauthentication_required",
      )
    }

    // Only trust session creation time (authentication event), never session.updatedAt which Better Auth refreshes on ordinary requests.
    const authenticatedAt = sessionRecord?.createdAt ?? null
    const isRecentSession =
      authenticatedAt !== null &&
      Date.now() - authenticatedAt.getTime() <= RECENT_OAUTH_REAUTH_WINDOW_MS

    if (!isRecentSession) {
      throw new AuthorizationError(
        "Sign in again to reverify your identity before completing this sensitive action.",
        "reauthentication_required",
      )
    }
  }
}
