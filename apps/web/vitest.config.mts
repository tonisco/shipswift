import path from "node:path"

import dotenv from "dotenv"
import { defineConfig } from "vitest/config"

dotenv.config({ path: path.resolve(import.meta.dirname, ".env"), quiet: true })
dotenv.config({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true })

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "server-only": path.resolve(import.meta.dirname, "./tests/helpers/server-only-stub.ts"),
    },
  },
  test: {
    environment: "node",
    fileParallelism: false,
    include: ["tests/**/*.test.ts"],
  },
})
