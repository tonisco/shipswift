import { headers as nextHeaders } from "next/headers"

import { getServerEnv } from "../config/env"
import { getPrismaClient } from "../infrastructure/prisma"
import type { ActorSessionContext, StaffRole } from "../modules/identity/domain/access"
import { AuthorizationError } from "../modules/identity/domain/errors"
import { getAuth } from "./config"

export async function resolveServerActor(
  explicitHeaders?: Headers,
): Promise<ActorSessionContext | null> {
  const requestHeaders = explicitHeaders ?? (await nextHeaders())
  const sessionResult = await getAuth().api.getSession({
    headers: requestHeaders,
  })

  if (!sessionResult?.user?.id || !sessionResult.session?.id) {
    return null
  }

  const prisma = getPrismaClient()
  const [userRecord, sessionRecord, preferences] = await Promise.all([
    prisma.user.findUnique({
      where: { id: sessionResult.user.id },
      include: {
        memberships: {
          where: { status: "active" },
          include: { company: true },
          orderBy: { createdAt: "asc" },
        },
        staffAssignments: {
          select: { companyId: true },
        },
      },
    }),
    prisma.session.findUnique({
      where: { id: sessionResult.session.id },
      select: { id: true, twoFactorVerifiedAt: true, expiresAt: true },
    }),
    prisma.userPreferences.findUnique({
      where: { userId: sessionResult.user.id },
      select: { activeCompanyId: true },
    }),
  ])

  if (!userRecord || userRecord.deletedAt !== null || !sessionRecord) {
    return null
  }

  if (sessionRecord.expiresAt.getTime() <= Date.now()) {
    return null
  }

  const activeMemberships = userRecord.memberships.map((m) => ({
    membershipId: m.id,
    companyId: m.companyId,
    companyName: m.company.name,
    role: m.role,
    status: m.status,
  }))

  const activeCompanyId =
    activeMemberships.find((m) => m.companyId === preferences?.activeCompanyId)?.companyId ??
    activeMemberships[0]?.companyId ??
    null

  return {
    userId: userRecord.id,
    email: userRecord.email,
    name: userRecord.name,
    emailVerified: userRecord.emailVerified,
    twoFactorEnabled: Boolean(userRecord.twoFactorEnabled),
    staffRole: userRecord.staffRole as StaffRole,
    sessionId: sessionRecord.id,
    sessionTwoFactorVerifiedAt: sessionRecord.twoFactorVerifiedAt,
    deletedAt: userRecord.deletedAt,
    memberships: activeMemberships,
    staffAssignedCompanyIds: userRecord.staffAssignments.map((a) => a.companyId),
    activeCompanyId,
  }
}

/**
 * Validates Origin/Referer against allowlisted web origins and Expo scheme for cookie-authenticated mutations.
 */
export function assertTrustedOrigin(request: Request): void {
  const origin = request.headers.get("origin")
  if (!origin) {
    // Allow non-browser / mobile clients that omit Origin and send explicit session cookie headers or Bearer tokens.
    return
  }

  const env = getServerEnv()
  const requestOrigin = new URL(request.url).origin
  const allowed = env.TRUSTED_ORIGINS.split(",")
    .map((item) => item.trim())
    .filter(Boolean)

  if (
    origin === requestOrigin ||
    origin === env.APP_URL ||
    allowed.some((entry) => origin === entry || (entry.endsWith("://") && origin.startsWith(entry)))
  ) {
    return
  }

  throw new AuthorizationError("Request origin is not trusted.", "invalid_origin")
}

export function sanitizeNextPath(
  rawPath: string | null | undefined,
  fallback = "/client/dashboard",
): string {
  if (!rawPath || !rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return fallback
  }
  return rawPath
}
