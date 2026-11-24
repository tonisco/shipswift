import path from "node:path"

import dotenv from "dotenv"
import { defineConfig } from "prisma/config"

// Load apps/web/.env first when present, then fall back to monorepo root .env.
dotenv.config({ path: path.resolve(import.meta.dirname, ".env"), quiet: true })
dotenv.config({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true })

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url:
      process.env.DATABASE_URL ??
      "postgresql://postgres:postgres@localhost:5432/shipswift?schema=public",
  },
})
