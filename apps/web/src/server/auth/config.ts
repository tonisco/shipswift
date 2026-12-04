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
import { getOrRefreshAppleClientSecret } from "./apple-secret"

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

function buildAuthInstance(appleSecretToken: string | null) {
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

  if (env.APPLE_CLIENT_ID && appleSecretToken) {
    socialProviders.apple = {
      clientId: env.APPLE_CLIENT_ID,
      clientSecret: appleSecretToken,
      appBundleIdentifier: env.APPLE_APP_BUNDLE_ID,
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
    account: {
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        trustedProviders: [],
      },
    },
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
          category: "transactional_auth",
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
          category: "transactional_auth",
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
      before: createAuthMiddleware(async (ctx) => {
        if (
          (ctx.path === "/two-factor/verify-totp" ||
            ctx.path === "/two-factor/verify-backup-code" ||
            ctx.path === "/two-factor/verify-otp") &&
          ctx.body &&
          typeof ctx.body === "object" &&
          (ctx.body as Record<string, unknown>).trustDevice === true
        ) {
          const sessionUserId = ctx.context.session?.user?.id
          if (sessionUserId) {
            const dbUser = await prisma.user.findUnique({
              where: { id: sessionUserId },
              select: { staffRole: true },
            })
            if (dbUser && dbUser.staffRole !== "none") {
              throw APIError.from("FORBIDDEN", {
                code: "STAFF_TRUST_DEVICE_DISABLED",
                message: "Trusted-device bypass is disabled for staff accounts.",
              })
            }
          }
        }
      }),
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

          const verifiedUserId =
            ctx.context.newSession?.user?.id ?? ctx.context.session?.user?.id ?? null
          if (verifiedUserId) {
            const dbUser = await prisma.user.findUnique({
              where: { id: verifiedUserId },
              select: { staffRole: true },
            })
            if (dbUser && dbUser.staffRole !== "none") {
              const trustCookie = ctx.context.createAuthCookie("trust_device", { maxAge: 0 })
              ctx.setCookie(trustCookie.name, "", { ...trustCookie.attributes, maxAge: 0 })
            }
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
  shipswiftAppleSecretToken?: string | null
}

export function getAuth(): AuthInstance {
  const env = getServerEnv()
  const resolvedApple = getOrRefreshAppleClientSecret({
    clientId: env.APPLE_CLIENT_ID,
    teamId: env.APPLE_TEAM_ID,
    keyId: env.APPLE_KEY_ID,
    privateKey: env.APPLE_PRIVATE_KEY,
    staticClientSecret: env.APPLE_CLIENT_SECRET,
  })
  const appleSecretToken = resolvedApple?.token ?? null

  if (!globalForAuth.shipswiftAuth || resolvedApple?.renewed) {
    globalForAuth.shipswiftAppleSecretToken = appleSecretToken
    globalForAuth.shipswiftAuth = buildAuthInstance(appleSecretToken)
  }
  return globalForAuth.shipswiftAuth
}

export function getSocialProvidersAvailability(): {
  readonly google: boolean
  readonly apple: boolean
} {
  const env = getServerEnv()
  const appleConfigured = Boolean(
    env.APPLE_CLIENT_ID &&
    (env.APPLE_CLIENT_SECRET || (env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY)),
  )
  return {
    google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    apple: appleConfigured,
  }
}
