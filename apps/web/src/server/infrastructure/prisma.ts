import { PrismaPg } from "@prisma/adapter-pg"

import { PrismaClient } from "../../generated/prisma/client"
import { requireDatabaseUrl } from "../config/env"

const globalForPrisma = globalThis as unknown as {
  shipswiftPrisma?: PrismaClient
}

export function getPrismaClient(): PrismaClient {
  if (!globalForPrisma.shipswiftPrisma) {
    const adapter = new PrismaPg({
      connectionString: requireDatabaseUrl(),
    })
    globalForPrisma.shipswiftPrisma = new PrismaClient({ adapter })
  }

  return globalForPrisma.shipswiftPrisma
}

export async function disconnectPrismaClient(): Promise<void> {
  if (globalForPrisma.shipswiftPrisma) {
    await globalForPrisma.shipswiftPrisma.$disconnect()
    globalForPrisma.shipswiftPrisma = undefined
  }
}
