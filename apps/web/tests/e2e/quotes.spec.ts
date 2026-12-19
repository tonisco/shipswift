import { createHmac, randomUUID } from "node:crypto"
import path from "node:path"

import AxeBuilder from "@axe-core/playwright"
import { expect, type Page, test } from "@playwright/test"
import { hashPassword } from "better-auth/crypto"
import dotenv from "dotenv"
import { Pool } from "pg"

dotenv.config({ path: path.resolve(process.cwd(), ".env"), quiet: true })
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), quiet: true })

function decodeBase32(base32: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  const normalized = base32.toUpperCase().replace(/=+$/g, "").replace(/\s+/g, "")
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of normalized) {
    const idx = alphabet.indexOf(char)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

function generateTotpFromUri(totpUri: string): string {
  const secret = new URL(totpUri).searchParams.get("secret") ?? ""
  const key = decodeBase32(secret)
  const counter = Math.floor(Date.now() / 1000 / 30)
  const counterBuf = Buffer.alloc(8)
  counterBuf.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac("sha1", key).update(counterBuf).digest()
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f
  const code =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff)
  return String(code % 1_000_000).padStart(6, "0")
}

async function signInViaUi(page: Page, email: string, password: string, expectedUrl: RegExp) {
  await page.goto("/login")
  await page.getByLabel("Work email").fill(email)
  await page.getByLabel("Password", { exact: true }).fill(password)

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.getByRole("button", { name: /^Sign in$/i }).click()
    const rateLimited = page.getByText(/Too many requests/i)
    const result = await Promise.race([
      page.waitForURL(expectedUrl, { timeout: 6_000 }).then(() => "navigated" as const),
      rateLimited.waitFor({ state: "visible", timeout: 6_000 }).then(() => "rate_limited" as const),
    ]).catch(() => "retry" as const)

    if (result === "navigated") {
      return
    }
    if (attempt < 2) {
      await new Promise((resolve) =>
        setTimeout(resolve, result === "rate_limited" ? 10_500 : 1_500),
      )
    }
  }

  await expect(page).toHaveURL(expectedUrl)
}

test.describe("R2 public quote wizard, workspace quote workflow, and booking acceptance", () => {
  test("submits a public quote, verifies user, claims into workspace, and persists across reload", async ({
    page,
  }) => {
    const unique = Date.now()
    const email = `e2e-r2-claim-${unique}@shipswift.example`
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })

    try {
      await page.goto("/quote?service=Air%20freight")
      const axeQuote = await new AxeBuilder({ page }).analyze()
      expect(axeQuote.violations).toEqual([])

      await expect(page.getByLabel("Freight service")).toHaveValue("Air freight")

      await page.getByLabel("Origin city or port").fill("Felixstowe, UK")
      await page.getByLabel("Destination city or port").fill("Rotterdam, NL")
      await page.getByRole("button", { name: /Continue to cargo/i }).click()

      await page.getByLabel("Goods description").fill("Solar inverters")
      await page.getByRole("button", { name: /Review & contact details/i }).click()

      await page.getByLabel("Full name").fill("R2 Guest Shipper")
      await page.getByLabel("Work email").fill(email)
      await page.getByLabel("Company name").fill(`R2 Claim Co ${unique}`)
      await page.getByRole("button", { name: /Submit quote request/i }).click()

      await expect(page.getByText(/Quote request received/i)).toBeVisible()
      const refHeading = await page.locator("h2").textContent()
      expect(refHeading).toMatch(/^QT-/)

      const claimLink = page.getByRole("link", { name: /Create account & claim quote/i })
      await expect(claimLink).toHaveAttribute("href", /\/signup/)
      await claimLink.click()

      await expect(page).toHaveURL(/\/signup/)
      await page.getByLabel("Full name").fill("R2 Guest Shipper")
      await page.getByLabel("Password", { exact: true }).fill("Password123!")
      await page.getByRole("checkbox").check()
      await page.getByRole("button", { name: /Create account/i }).click()

      await expect(page).toHaveURL(/\/onboarding/)
      await page.getByLabel("Business name").fill(`R2 Claim Co ${unique}`)
      await page.getByLabel("Country").fill("United Kingdom")
      await page.getByRole("button", { name: /Continue/i }).click()
      await page.getByRole("button", { name: /Continue/i }).click()
      await page.getByRole("button", { name: /Create company workspace/i }).click()

      await expect(page).toHaveURL(/\/client\/quotes\?claim=/)

      await pool.query(`UPDATE "user" SET "emailVerified" = true WHERE email = $1`, [email])

      await page.getByRole("button", { name: /Claim guest quote/i }).click()
      const claimedQuoteLink = page.getByRole("link", {
        name: new RegExp(refHeading!.trim()),
      })
      await expect(claimedQuoteLink).toBeVisible()

      await page.reload()
      await expect(claimedQuoteLink).toBeVisible()
    } finally {
      await pool.query(
        `DELETE FROM outbox_events WHERE aggregate_id IN (SELECT id::text FROM quote_requests WHERE guest_email = $1)`,
        [email],
      )
      await pool.query(`DELETE FROM quote_requests WHERE guest_email = $1`, [email])
      await pool.query(`DELETE FROM companies WHERE name = $1`, [`R2 Claim Co ${unique}`])
      await pool.query(`DELETE FROM "user" WHERE email = $1`, [email])
      await pool.end()
    }
  })

  test("executes customer quote request, operations pricing & issue, and single booking acceptance", async ({
    browser,
    page,
  }) => {
    const unique = Date.now() + 77
    const customerEmail = `e2e-r2-cust-${unique}@shipswift.example`
    const opsEmail = `e2e-r2-ops-${unique}@shipswift.example`
    const companyName = `R2 E2E Freight ${unique}`
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })
    const opsContext = await browser.newContext()
    const opsPage = await opsContext.newPage()

    try {
      // Sign up and onboard customer
      await page.goto("/signup")
      await page.getByLabel("Full name").fill("R2 Customer")
      await page.getByLabel("Work email").fill(customerEmail)
      await page.getByLabel("Password", { exact: true }).fill("Password123!")
      await page.getByRole("checkbox").check()
      await page.getByRole("button", { name: /Create account/i }).click()
      await expect(page).toHaveURL(/\/onboarding/)

      await page.getByLabel("Business name").fill(companyName)
      await page.getByLabel("Country").fill("United Kingdom")
      await page.getByRole("button", { name: /Continue/i }).click()
      await page.getByRole("button", { name: /Continue/i }).click()
      await page.getByRole("button", { name: /Create company workspace/i }).click()
      await expect(page).toHaveURL(/\/client\/settings\/company/)

      // Provision operations user directly in DB, sign in via /login, then enroll + verify 2FA
      const opsUserId = randomUUID()
      const opsPasswordHash = await hashPassword("Password123!")
      await pool.query(
        `INSERT INTO "user" (id, name, email, "emailVerified", staff_role, "createdAt", "updatedAt")
         VALUES ($1, 'R2 Operations', $2, true, 'operations', NOW(), NOW())`,
        [opsUserId, opsEmail],
      )
      await pool.query(
        `INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES ($1, $2, 'credential', $2, $3, NOW(), NOW())`,
        [randomUUID(), opsUserId, opsPasswordHash],
      )
      await pool.query(
        `INSERT INTO staff_assignments (id, user_id, company_id)
         SELECT $3, $1, id
         FROM companies
         WHERE name = $2`,
        [opsUserId, companyName, randomUUID()],
      )

      await signInViaUi(opsPage, opsEmail, "Password123!", /\/two-factor-setup/)

      const totpURI = await opsPage.evaluate(async () => {
        const res = await fetch("/api/auth/two-factor/enable", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ password: "Password123!", issuer: "ShipSwift" }),
        })
        if (!res.ok) {
          throw new Error(`two-factor enable failed: ${res.status}`)
        }
        const data = (await res.json()) as { totpURI: string }
        return data.totpURI
      })
      const totpCode = generateTotpFromUri(totpURI)
      const verified = await opsPage.evaluate(async (code) => {
        const res = await fetch("/api/auth/two-factor/verify-totp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ code, trustDevice: false }),
        })
        return res.ok
      }, totpCode)
      expect(verified).toBe(true)

      // Customer submits structured quote request from workspace
      await page.goto("/client/shipments/new?type=quote")
      await page.getByLabel("Origin city or port").fill("Shanghai, CN")
      await page.getByLabel("Destination city or port").fill("Southampton, UK")
      await page.getByLabel("Goods description").fill("Electronic shelving units")
      await page.getByRole("button", { name: /Submit quote request/i }).click()

      await expect(page).toHaveURL(/\/client\/quotes\/[0-9a-f-]+$/)
      const quoteUrl = page.url()
      const quoteId = quoteUrl.split("/").pop()!

      await page.reload()
      await expect(
        page.getByRole("heading", { name: /Shanghai, CN → Southampton, UK/i }),
      ).toBeVisible()

      // Operations staff prices and issues offer in admin editor
      await opsPage.goto(`/admin/quotes/${quoteId}/edit`)
      await expect(opsPage.getByLabel("Description").first()).toBeVisible()
      await opsPage.getByLabel("Selling (USD)").first().fill("2400.00")
      await opsPage.getByLabel("Est. carrier cost").first().fill("1800.00")
      await opsPage
        .getByLabel("Customer note (visible to customer)")
        .fill("Includes port handling.")
      await opsPage
        .getByLabel("Internal staff note (hidden from customers)")
        .fill("CONFIDENTIAL_MARGIN_NOTE")
      await opsPage.getByRole("button", { name: /Issue quote to customer/i }).click()

      await expect(opsPage).toHaveURL(new RegExp(`/admin/quotes/${quoteId}$`))
      await expect(opsPage.getByText("Internal note: CONFIDENTIAL_MARGIN_NOTE")).toBeVisible()

      // Customer inspects quote detail, confirms internal fields hidden & Axe clean, then accepts once
      await page.reload()
      await expect(page.getByText("USD 2400.00").first()).toBeVisible()
      const axeDetail = await new AxeBuilder({ page }).analyze()
      expect(axeDetail.violations).toEqual([])
      await expect(page.getByText("CONFIDENTIAL_MARGIN_NOTE")).toHaveCount(0)
      await expect(page.getByText("1800.00")).toHaveCount(0)

      await page.getByRole("button", { name: /Accept quote/i }).click()
      await expect(page.getByText("Awaiting carrier confirmation", { exact: true })).toBeVisible()
      await expect(page.getByRole("button", { name: /Accept quote/i })).toHaveCount(0)

      await page.reload()
      await expect(page.getByText("Awaiting carrier confirmation", { exact: true })).toBeVisible()
      await expect(page.getByRole("button", { name: /Accept quote/i })).toHaveCount(0)
    } finally {
      await opsContext.close()
      await pool.query(
        `DELETE FROM outbox_events WHERE aggregate_id IN (SELECT id::text FROM quote_requests WHERE company_id IN (SELECT id FROM companies WHERE name = $1))`,
        [companyName],
      )
      await pool.query(
        `DELETE FROM bookings WHERE company_id IN (SELECT id FROM companies WHERE name = $1)`,
        [companyName],
      )
      await pool.query(
        `DELETE FROM quote_acceptances WHERE company_id IN (SELECT id FROM companies WHERE name = $1)`,
        [companyName],
      )
      await pool.query(
        `DELETE FROM quote_requests WHERE company_id IN (SELECT id FROM companies WHERE name = $1)`,
        [companyName],
      )
      await pool.query(`DELETE FROM companies WHERE name = $1`, [companyName])
      await pool.query(`DELETE FROM "user" WHERE email IN ($1, $2)`, [customerEmail, opsEmail])
      await pool.end()
    }
  })

  test("directory search clears loading indicator cleanly even when pagination is clicked during search debounce or slow search", async ({
    page,
  }) => {
    const suffix = Date.now() + 777
    const customerEmail = `e2e-dir-customer-${suffix}@shipswift.example`
    const companyName = `Directory Race Corp ${suffix}`
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })

    try {
      const userId = randomUUID()
      const companyId = randomUUID()
      const passwordHash = await hashPassword("Password123!")

      await pool.query(
        `INSERT INTO "user" (id, name, email, "emailVerified", staff_role, "createdAt", "updatedAt")
         VALUES ($1, 'Directory Tester', $2, true, 'none', NOW(), NOW())`,
        [userId, customerEmail],
      )
      await pool.query(
        `INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES ($1, $2, 'credential', $2, $3, NOW(), NOW())`,
        [randomUUID(), userId, passwordHash],
      )
      await pool.query(
        `INSERT INTO companies (id, name, country, created_at, updated_at)
         VALUES ($1, $2, 'United Kingdom', NOW(), NOW())`,
        [companyId, companyName],
      )
      await pool.query(
        `INSERT INTO company_memberships (id, user_id, company_id, role, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'customer_admin', 'active', NOW(), NOW())`,
        [randomUUID(), userId, companyId],
      )
      await pool.query(
        `INSERT INTO user_preferences (id, user_id, active_company_id, updated_at)
         VALUES ($1, $2, $3, NOW())`,
        [randomUUID(), userId, companyId],
      )

      await page.goto("/login")
      await page.getByLabel("Work email").fill(customerEmail)
      await page.getByLabel("Password", { exact: true }).fill("Password123!")
      await expect(async () => {
        await page.getByRole("button", { name: /^Sign in$/i }).click()
        await expect(page).toHaveURL(/\/client\//, { timeout: 6_000 })
      }).toPass({ intervals: [2_000, 10_500], timeout: 30_000 })

      const baseMs = Date.now()
      for (let i = 1; i <= 55; i += 1) {
        const ref = `SSQ-RACE-${suffix}-${String(i).padStart(3, "0")}`
        const createdAt = new Date(baseMs - i * 1000)
        await pool.query(
          `INSERT INTO quote_requests (id, reference, company_id, created_by_id, origin, destination, service, status, submitted_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'submitted', $8, $8, $8)`,
          [
            randomUUID(),
            ref,
            companyId,
            userId,
            i === 55 ? "Yokohama, JP" : "Ningbo, CN",
            "London Gateway, UK",
            "Ocean freight",
            createdAt,
          ],
        )
      }

      await page.route("**/api/v1/quotes?*", async (route) => {
        const url = route.request().url()
        if (url.includes("q=Yokohama")) {
          await new Promise((resolve) => setTimeout(resolve, 200))
        } else if (url.includes("cursor=")) {
          await new Promise((resolve) => setTimeout(resolve, 600))
        }
        await route.continue()
      })

      await page.goto("/client/quotes")
      const loadMoreBtn = page.getByRole("button", { name: /Load more quotes/i })
      await expect(loadMoreBtn).toBeVisible()

      // Start pagination (slower response) and immediately trigger search (faster response)
      await loadMoreBtn.click()
      await page.getByLabel("Search quotes").fill("Yokohama")

      await expect(page.getByText("Searching workspace quotes...")).toHaveCount(0, {
        timeout: 10000,
      })
      await expect(page.getByText("Yokohama, JP → London Gateway, UK")).toBeVisible()
      await expect(page.getByText(`SSQ-RACE-${suffix}-055`, { exact: true })).toBeVisible()
      // Wait past delayed cursor response to confirm stale pagination never overwrites search results
      await expect(page.getByText("Ningbo, CN → London Gateway, UK")).toHaveCount(0)
      await expect
        .poll(async () => page.getByText("Ningbo, CN → London Gateway, UK").count(), {
          intervals: [250, 500],
          timeout: 1500,
        })
        .toBe(0)
    } finally {
      await pool.query(
        `DELETE FROM quote_requests WHERE company_id IN (SELECT id FROM companies WHERE name = $1)`,
        [companyName],
      )
      await pool.query(`DELETE FROM companies WHERE name = $1`, [companyName])
      await pool.query(`DELETE FROM "user" WHERE email = $1`, [customerEmail])
      await pool.end()
    }
  })
})
