import { expo } from "@better-auth/expo"
import { betterAuth } from "better-auth"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { nextCookies } from "better-auth/next-js"
import { twoFactor } from "better-auth/plugins/two-factor"

import { createCommunicationsDeps } from "../composition/communications"
import { getServerEnv } from "../config/env"
import { getPrismaClient } from "../infrastructure/prisma"
import { sendTransactionalEmail } from "../modules/communications/application/use-cases"

function parseTrustedOrigins(raw: string, appUrl: string): string[] {
  const entries = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (!entries.includes(appUrl)) {
    entries.push(appUrl)
  }
  return entries
}

function buildAuthInstance() {
  const env = getServerEnv()
  const prisma = getPrismaClient()
  const communications = createCommunicationsDeps()
  const baseUrl = env.BETTER_AUTH_URL ?? env.APP_URL
  const isLocalHost = (() => {
    try {
      const host = new URL(baseUrl).hostname
      return host === "localhost" || host === "127.0.0.1"
    } catch {
      return false
    }
  })()
  const secret =
    env.BETTER_AUTH_SECRET ??
    (env.NODE_ENV === "production" && !isLocalHost
      ? (() => {
          throw new Error("BETTER_AUTH_SECRET is required in production.")
        })()
      : "shipswift-development-only-better-auth-secret-32chars")

  const socialProviders: {
    google?: { readonly clientId: string; readonly clientSecret: string }
    apple?: {
      readonly clientId: string
      readonly clientSecret: string
      readonly appBundleIdentifier?: string
    }
  } = {}

  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    }
  }

  if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) {
    socialProviders.apple = {
      clientId: env.APPLE_CLIENT_ID,
      clientSecret: env.APPLE_CLIENT_SECRET,
      appBundleIdentifier: "com.shipswift.app",
    }
  }

  return betterAuth({
    appName: "ShipSwift",
    baseURL: baseUrl,
    secret,
    database: prismaAdapter(prisma, {
      provider: "postgresql",
    }),
    trustedOrigins: parseTrustedOrigins(env.TRUSTED_ORIGINS, env.APP_URL),
    user: {
      additionalFields: {
        staffRole: {
          type: "string",
          required: false,
          defaultValue: "none",
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      requireEmailVerification: env.REQUIRE_EMAIL_VERIFICATION === "true",
      async sendResetPassword({ user, url }) {
        await sendTransactionalEmail(communications, {
          to: user.email,
          subject: "Reset your ShipSwift password",
          text: [
            `Hello ${user.name || "there"},`,
            "",
            "We received a request to reset your ShipSwift password.",
            `Open this link to choose a new password: ${url}`,
            "",
            "If you did not request a password reset, you can ignore this email.",
          ].join("\n"),
          templateName: "auth_password_reset",
        })
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      async sendVerificationEmail({ user, url }) {
        await sendTransactionalEmail(communications, {
          to: user.email,
          subject: "Verify your ShipSwift email address",
          text: [
            `Hello ${user.name || "there"},`,
            "",
            "Confirm your email address to activate your ShipSwift account.",
            `Verify your email: ${url}`,
          ].join("\n"),
          templateName: "auth_email_verification",
        })
      },
    },
    ...(Object.keys(socialProviders).length > 0 ? { socialProviders } : {}),
    databaseHooks: {
      session: {
        create: {
          async before(session) {
            const dbUser = await prisma.user.findUnique({
              where: { id: session.userId },
              select: { deletedAt: true },
            })
            if (dbUser?.deletedAt) {
              throw APIError.from("FORBIDDEN", {
                code: "ACCOUNT_DELETED",
                message: "This account has been deleted.",
              })
            }
          },
        },
      },
    },
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path === "/two-factor/verify-totp" ||
          ctx.path === "/two-factor/verify-backup-code" ||
          ctx.path === "/two-factor/verify-otp"
        ) {
          const returned = ctx.context.returned
          if (
            returned === undefined ||
            returned === null ||
            returned instanceof Error ||
            (returned instanceof Response && !returned.ok) ||
            (typeof returned === "object" &&
              "statusCode" in returned &&
              typeof (returned as { statusCode?: unknown }).statusCode === "number" &&
              (returned as { statusCode: number }).statusCode >= 400)
          ) {
            return
          }

          const candidateSessionIds = [
            ctx.context.newSession?.session?.id,
            ctx.context.session?.session?.id,
          ].filter((id): id is string => typeof id === "string" && id.length > 0)

          const returnedToken =
            typeof returned === "object" &&
            "token" in returned &&
            typeof (returned as { token?: unknown }).token === "string"
              ? (returned as { token: string }).token
              : null

          if (candidateSessionIds.length > 0 || returnedToken) {
            await prisma.session.updateMany({
              where: returnedToken
                ? {
                    OR: [
                      ...(candidateSessionIds.length > 0
                        ? [{ id: { in: candidateSessionIds } }]
                        : []),
                      { token: returnedToken },
                    ],
                  }
                : { id: { in: candidateSessionIds } },
              data: { twoFactorVerifiedAt: new Date() },
            })
          }
        }
      }),
    },
    plugins: [
      twoFactor({
        issuer: "ShipSwift",
        allowPasswordless: true,
      }),
      expo(),
      nextCookies(),
    ],
  })
}

type AuthInstance = ReturnType<typeof buildAuthInstance>

const globalForAuth = globalThis as unknown as {
  shipswiftAuth?: AuthInstance
}

export function getAuth(): AuthInstance {
  if (!globalForAuth.shipswiftAuth) {
    globalForAuth.shipswiftAuth = buildAuthInstance()
  }
  return globalForAuth.shipswiftAuth
}

export function getSocialProvidersAvailability(): {
  readonly google: boolean
  readonly apple: boolean
} {
  const env = getServerEnv()
  return {
    google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    apple: Boolean(env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET),
  }
}
