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

  const financeUser = await prisma.user.upsert({
    where: { email: "finance.pilot@shipswift.example" },
    update: { deletedAt: null, staffRole: "finance" },
    create: {
      id: "seed-user-finance-pilot",
      name: "Morgan Patel",
      email: "finance.pilot@shipswift.example",
      emailVerified: true,
      staffRole: "finance",
      twoFactorEnabled: false,
    },
  })

  const financeLeadUser = await prisma.user.upsert({
    where: { email: "finance.lead@shipswift.example" },
    update: { deletedAt: null, staffRole: "finance" },
    create: {
      id: "seed-user-finance-lead",
      name: "Taylor Brooks",
      email: "finance.lead@shipswift.example",
      emailVerified: true,
      staffRole: "finance",
      twoFactorEnabled: false,
    },
  })

  const configAdminUser = await prisma.user.upsert({
    where: { email: "config.admin@shipswift.example" },
    update: { deletedAt: null, staffRole: "config_admin" },
    create: {
      id: "seed-user-config-admin",
      name: "Casey Vance",
      email: "config.admin@shipswift.example",
      emailVerified: true,
      staffRole: "config_admin",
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

  for (const staff of [financeUser, financeLeadUser]) {
    await prisma.staffAssignment.upsert({
      where: {
        userId_companyId: {
          userId: staff.id,
          companyId: northstar.id,
        },
      },
      update: {},
      create: {
        userId: staff.id,
        companyId: northstar.id,
      },
    })
  }

  const existingNorthstarQuote = await prisma.quoteRequest.findUnique({
    where: { reference: "QT-SEED-1001" },
  })
  if (!existingNorthstarQuote) {
    const validUntil = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
    await prisma.quoteRequest.create({
      data: {
        reference: "QT-SEED-1001",
        companyId: northstar.id,
        createdById: northstarAdmin.id,
        origin: "Shanghai, China",
        destination: "London, United Kingdom",
        service: "Ocean freight",
        status: "quoted",
        submittedAt: new Date(),
        cargoItems: {
          create: {
            goodsDescription: "Home textiles in export cartons",
            packageCount: 18,
            grossWeightKg: 420.5,
            lengthCm: 60,
            widthCm: 40,
            heightCm: 40,
          },
        },
        routeLegs: {
          create: {
            sequence: 1,
            origin: "Shanghai, China",
            destination: "London, United Kingdom",
            service: "Ocean freight",
          },
        },
        versions: {
          create: {
            versionNumber: 1,
            status: "issued",
            currency: "GBP",
            totalAmountMinor: 184000,
            estimatedCarrierCostMinor: 142000,
            customerNote: "Includes port handling and UK customs clearance.",
            internalNote: "Target margin 22.8% via Bluewater partner schedule.",
            validUntil,
            createdById: operatorUser.id,
            issuedById: operatorUser.id,
            issuedAt: new Date(),
            chargeLines: {
              create: [
                {
                  sortOrder: 1,
                  label: "Ocean freight (LCL consolidation)",
                  category: "freight",
                  amountMinor: 145000,
                  estimatedCostMinor: 118000,
                },
                {
                  sortOrder: 2,
                  label: "Origin & destination port handling",
                  category: "handling",
                  amountMinor: 39000,
                  estimatedCostMinor: 24000,
                },
              ],
            },
          },
        },
      },
    })
  }

  const existingLumenQuote = await prisma.quoteRequest.findUnique({
    where: { reference: "QT-SEED-2001" },
  })
  if (!existingLumenQuote) {
    await prisma.quoteRequest.create({
      data: {
        reference: "QT-SEED-2001",
        companyId: lumen.id,
        createdById: lumenAdmin.id,
        origin: "Ningbo, China",
        destination: "Lagos, Nigeria",
        service: "Air freight",
        status: "submitted",
        submittedAt: new Date(),
        cargoItems: {
          create: {
            goodsDescription: "Studio lighting hardware",
            packageCount: 8,
            grossWeightKg: 145.0,
            lengthCm: 55,
            widthCm: 45,
            heightCm: 35,
          },
        },
        routeLegs: {
          create: {
            sequence: 1,
            origin: "Ningbo, China",
            destination: "Lagos, Nigeria",
            service: "Air freight",
          },
        },
      },
    })
  }

  const seedCarriers = [
    {
      name: "Bluewater Freight",
      service: "Ocean freight",
      contactEmail: "ocean@shipswift.example",
    },
    { name: "Skybridge Cargo", service: "Air freight", contactEmail: "air@shipswift.example" },
    { name: "Landline Logistics", service: "Road freight", contactEmail: "road@shipswift.example" },
  ]
  for (const carrier of seedCarriers) {
    const existingCarrier = await prisma.carrier.findFirst({ where: { name: carrier.name } })
    if (!existingCarrier) {
      await prisma.carrier.create({
        data: {
          name: carrier.name,
          service: carrier.service,
          contactEmail: carrier.contactEmail,
          status: "active",
        },
      })
    }
  }

  const existingPolicy = await prisma.lossPolicy.findFirst({ where: { active: true } })
  if (!existingPolicy) {
    await prisma.lossPolicy.upsert({
      where: { version: 1 },
      update: { active: true },
      create: {
        version: 1,
        companySharePercent: 20,
        termsSummary:
          "ShipSwift covers 20% of verified net physical cargo loss after documented complete, undamaged origin intake inspection.",
        active: true,
        approvedById: financeLeadUser.id,
        approvedAt: new Date(),
      },
    })
  }

  const skybridge = await prisma.carrier.findFirst({ where: { name: "Skybridge Cargo" } })
  const bluewater = await prisma.carrier.findFirst({ where: { name: "Bluewater Freight" } })

  await prisma.serviceArea.upsert({
    where: { code: "CN-NG-AIR" },
    update: {},
    create: {
      code: "CN-NG-AIR",
      name: "China to Nigeria Air Express",
      originCountry: "China",
      originCity: "Ningbo",
      destinationCountry: "Nigeria",
      destinationCity: "Lagos",
      service: "Air freight",
      carrierId: skybridge?.id ?? null,
      leadTimeMinDays: 4,
      leadTimeMaxDays: 7,
      status: "active",
      createdById: configAdminUser.id,
      updatedById: configAdminUser.id,
    },
  })

  await prisma.serviceArea.upsert({
    where: { code: "CN-UK-SEA" },
    update: {},
    create: {
      code: "CN-UK-SEA",
      name: "China to United Kingdom Ocean Consolidated",
      originCountry: "China",
      originCity: "Shanghai",
      destinationCountry: "United Kingdom",
      destinationCity: "London",
      service: "Ocean freight",
      carrierId: bluewater?.id ?? null,
      leadTimeMinDays: 22,
      leadTimeMaxDays: 30,
      status: "active",
      createdById: configAdminUser.id,
      updatedById: configAdminUser.id,
    },
  })

  await prisma.rateRule.upsert({
    where: { code: "CN-NG-AIR-STD" },
    update: {},
    create: {
      code: "CN-NG-AIR-STD",
      name: "China to Nigeria Standard Air Tariff",
      service: "Air freight",
      originZone: "China",
      destinationZone: "Nigeria",
      carrierId: skybridge?.id ?? null,
      status: "active",
      activeVersionNumber: 1,
      createdById: configAdminUser.id,
      versions: {
        create: {
          versionNumber: 1,
          status: "active",
          currency: "USD",
          baseChargeMinor: 25000,
          perKgMinor: 650,
          minChargeMinor: 35000,
          fuelSurchargeBps: 800,
          estimatedMarginBps: 1800,
          effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          notes: "Initial pilot tariff",
          createdById: configAdminUser.id,
          publishedById: configAdminUser.id,
          publishedAt: new Date(),
        },
      },
    },
  })

  const seedTemplates = [
    {
      templateKey: "quote.issued",
      name: "Quote Issued Notification",
      subjectTemplate: "ShipSwift Quote {{quoteReference}} is ready",
      bodyTemplate:
        "Hello {{customerName}}, your quote {{quoteReference}} for {{origin}} to {{destination}} ({{totalAmount}}) is ready for review.",
      variables: ["quoteReference", "customerName", "origin", "destination", "totalAmount"],
    },
    {
      templateKey: "booking.confirmed",
      name: "Booking Confirmed Notification",
      subjectTemplate: "Booking {{bookingReference}} confirmed",
      bodyTemplate:
        "Hello {{customerName}}, carrier confirmation is complete for booking {{bookingReference}} (shipment {{shipmentReference}}).",
      variables: ["customerName", "bookingReference", "shipmentReference"],
    },
  ]

  for (const tpl of seedTemplates) {
    await prisma.notificationTemplate.upsert({
      where: { templateKey: tpl.templateKey },
      update: {},
      create: {
        templateKey: tpl.templateKey,
        name: tpl.name,
        channel: "email",
        status: "active",
        activeVersionNumber: 1,
        updatedById: configAdminUser.id,
        versions: {
          create: {
            versionNumber: 1,
            status: "published",
            subjectTemplate: tpl.subjectTemplate,
            bodyTemplate: tpl.bodyTemplate,
            variables: tpl.variables,
            changeNote: "Initial pilot version",
            createdById: configAdminUser.id,
            publishedById: configAdminUser.id,
            publishedAt: new Date(),
          },
        },
      },
    })
  }

  console.warn(
    "ShipSwift R0-R6 seed applied cleanly (Northstar Home, Lumen Studio, scoped staff + config_admin, quotes, carriers, rate rules, service areas, templates, and loss policy).",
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
