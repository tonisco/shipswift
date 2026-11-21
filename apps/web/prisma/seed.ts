/**
 * Placeholder Prisma seed script for R0 scaffolding.
 * Seed data for synthetic pilot companies and staff accounts will be added once R0/R1 tables exist.
 */
async function main(): Promise<void> {
  console.warn("ShipSwift seed skipped: no Prisma models are defined yet.")
}

main().catch((error: unknown) => {
  console.error("Seed failed:", error)
  process.exitCode = 1
})
