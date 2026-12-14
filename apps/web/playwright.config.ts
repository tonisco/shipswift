import { defineConfig, devices } from "@playwright/test"

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000"

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: "pnpm start",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env: {
          ...process.env,
          PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER ?? "sandbox",
          ALLOW_LOCAL_SANDBOX_E2E: process.env.ALLOW_LOCAL_SANDBOX_E2E ?? "true",
          SANDBOX_PAYMENT_WEBHOOK_SECRET:
            process.env.SANDBOX_PAYMENT_WEBHOOK_SECRET ?? "playwright-sandbox-webhook-secret",
        },
      },
})
