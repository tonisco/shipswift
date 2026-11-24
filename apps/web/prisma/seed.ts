import { disconnectPrismaClient, getPrismaClient } from "../src/server/infrastructure/prisma"

/**
 * Idempotent R0 seed verifying database persistence with a baseline system AuditEvent.
 */
async function main(): Promise<void> {
  const prisma = getPrismaClient()

  const existing = await prisma.auditEvent.findFirst({
    where: {
      action: "system.r0_seed_initialized",
      resourceType: "system",
      resourceId: "r0-foundation",
    },
  })

  if (!existing) {
    await prisma.auditEvent.create({
      data: {
        action: "system.r0_seed_initialized",
        resourceType: "system",
        resourceId: "r0-foundation",
        metadata: { release: "R0", seededAt: new Date().toISOString() },
      },
    })
    console.warn("ShipSwift R0 seed created baseline audit event.")
  } else {
    console.warn("ShipSwift R0 seed already present (skipped duplicate insert).")
  }
}

main()
  .catch((error: unknown) => {
    console.error("Seed failed:", error)
    process.exitCode = 1
  })
  .finally(async () => {
    await disconnectPrismaClient()
  })
