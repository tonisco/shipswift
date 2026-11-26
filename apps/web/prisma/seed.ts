import path from "node:path"

import dotenv from "dotenv"

import { disconnectPrismaClient, getPrismaClient } from "../src/server/infrastructure/prisma"

dotenv.config({ path: path.resolve(process.cwd(), ".env"), quiet: true })
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), quiet: true })

/**
 * Idempotent R0-R1 seed creating baseline audit event, two synthetic companies, and a scoped operator.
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
  }

  let northstar = await prisma.company.findFirst({ where: { name: "Northstar Home" } })
  if (!northstar) {
    northstar = await prisma.company.create({
      data: {
        name: "Northstar Home",
        legalName: "Northstar Home Ltd",
        country: "United Kingdom",
        city: "London",
        primaryEmail: "shipping@northstar.example",
        defaultService: "Ocean freight",
        defaultLane: "Shanghai to London",
        billingProfile: {
          create: {
            billingName: "Northstar Home Ltd",
            billingEmail: "accounts@northstar.example",
            country: "United Kingdom",
            city: "London",
            currency: "GBP",
          },
        },
      },
    })
  }

  let lumen = await prisma.company.findFirst({ where: { name: "Lumen Studio" } })
  if (!lumen) {
    lumen = await prisma.company.create({
      data: {
        name: "Lumen Studio",
        legalName: "Lumen Studio Goods Inc",
        country: "Nigeria",
        city: "Lagos",
        primaryEmail: "team@lumenstudio.example",
        defaultService: "Air freight",
        defaultLane: "Ningbo to Lagos",
        billingProfile: {
          create: {
            billingName: "Lumen Studio Goods Inc",
            billingEmail: "billing@lumenstudio.example",
            country: "Nigeria",
            city: "Lagos",
            currency: "USD",
          },
        },
      },
    })
  }

  const northstarAdmin = await prisma.user.upsert({
    where: { email: "northstar.admin@shipswift.example" },
    update: { deletedAt: null },
    create: {
      id: "seed-user-northstar-admin",
      name: "Alex Morgan",
      email: "northstar.admin@shipswift.example",
      emailVerified: true,
      staffRole: "none",
    },
  })

  const lumenAdmin = await prisma.user.upsert({
    where: { email: "lumen.admin@shipswift.example" },
    update: { deletedAt: null },
    create: {
      id: "seed-user-lumen-admin",
      name: "Sam Okafor",
      email: "lumen.admin@shipswift.example",
      emailVerified: true,
      staffRole: "none",
    },
  })

  const operatorUser = await prisma.user.upsert({
    where: { email: "operations.pilot@shipswift.example" },
    update: { deletedAt: null, staffRole: "operations" },
    create: {
      id: "seed-user-operations-pilot",
      name: "Jordan Lee",
      email: "operations.pilot@shipswift.example",
      emailVerified: true,
      staffRole: "operations",
      twoFactorEnabled: false,
    },
  })

  await prisma.companyMembership.upsert({
    where: {
      userId_companyId: {
        userId: northstarAdmin.id,
        companyId: northstar.id,
      },
    },
    update: { role: "customer_admin", status: "active" },
    create: {
      userId: northstarAdmin.id,
      companyId: northstar.id,
      role: "customer_admin",
      status: "active",
    },
  })

  await prisma.companyMembership.upsert({
    where: {
      userId_companyId: {
        userId: lumenAdmin.id,
        companyId: lumen.id,
      },
    },
    update: { role: "customer_admin", status: "active" },
    create: {
      userId: lumenAdmin.id,
      companyId: lumen.id,
      role: "customer_admin",
      status: "active",
    },
  })

  await prisma.staffAssignment.upsert({
    where: {
      userId_companyId: {
        userId: operatorUser.id,
        companyId: northstar.id,
      },
    },
    update: {},
    create: {
      userId: operatorUser.id,
      companyId: northstar.id,
    },
  })

  console.warn(
    "ShipSwift R0-R1 seed applied cleanly (Northstar Home, Lumen Studio, and scoped operator).",
  )
}

main()
  .catch((error: unknown) => {
    console.error("Seed failed:", error)
    process.exitCode = 1
  })
  .finally(async () => {
    await disconnectPrismaClient()
  })
