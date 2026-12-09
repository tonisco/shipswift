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

test.describe("R3 booking confirmation, shipment milestones, delivery, and public tracking", () => {
  test("confirms booking into shipment, updates milestones, records delivery, and tracks publicly", async ({
    browser,
    page,
  }) => {
    test.setTimeout(45_000)
    const unique = Date.now()
    const customerEmail = `e2e-r3-cust-${unique}@shipswift.example`
    const opsEmail = `e2e-r3-ops-${unique}@shipswift.example`
    const password = "Password123!"
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })

    const customerId = `e2e-r3-c-${unique}`
    const opsId = `e2e-r3-o-${unique}`
    const companyId = randomUUID()
    const carrierId = randomUUID()
    const quoteId = randomUUID()
    const versionId = randomUUID()
    const acceptanceId = randomUUID()
    const bookingId = randomUUID()

    try {
      const passwordHash = await hashPassword(password)

      await pool.query(
        `INSERT INTO "user" (id, name, email, "emailVerified", "twoFactorEnabled", staff_role, "createdAt", "updatedAt")
         VALUES ($1, 'R3 E2E Customer', $2, true, false, 'none', now(), now()),
                ($3, 'R3 E2E Ops', $4, true, false, 'operations', now(), now())`,
        [customerId, customerEmail, opsId, opsEmail],
      )

      await pool.query(
        `INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES ($1, $2, 'credential', $2, $3, now(), now()),
                ($4, $5, 'credential', $5, $3, now(), now())`,
        [randomUUID(), customerId, passwordHash, randomUUID(), opsId],
      )

      await pool.query(
        `INSERT INTO companies (id, name, country, default_service, status, created_at, updated_at)
         VALUES ($1, $2, 'Nigeria', 'Ocean freight', 'active', now(), now())`,
        [companyId, `R3 E2E Logistics ${unique}`],
      )

      await pool.query(
        `INSERT INTO company_memberships (id, user_id, company_id, role, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'customer_admin', 'active', now(), now())`,
        [randomUUID(), customerId, companyId],
      )

      await pool.query(
        `INSERT INTO user_preferences (id, user_id, active_company_id, updated_at)
         VALUES ($1, $2, $3, now())`,
        [randomUUID(), customerId, companyId],
      )

      await pool.query(
        `INSERT INTO staff_assignments (id, user_id, company_id, created_at)
         VALUES ($1, $2, $3, now())`,
        [randomUUID(), opsId, companyId],
      )

      await pool.query(
        `INSERT INTO carriers (id, name, service, contact_email, status, created_at, updated_at)
         VALUES ($1, $2, 'Ocean freight', 'ops@carrier.example', 'active', now(), now())`,
        [carrierId, `E2E Ocean Line ${unique}`],
      )

      await pool.query(
        `INSERT INTO quote_requests (id, reference, company_id, created_by_id, origin, destination, service, status, submitted_at, accepted_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'Lagos, Nigeria', 'Rotterdam, Netherlands', 'Ocean freight', 'accepted', now(), now(), now(), now())`,
        [quoteId, `QT-E2E-${unique}`, companyId, customerId],
      )

      await pool.query(
        `INSERT INTO quote_versions (id, quote_request_id, version_number, status, currency, total_amount_minor, estimated_carrier_cost_minor, valid_until, created_by_id, issued_by_id, issued_at, created_at, updated_at)
         VALUES ($1, $2, 1, 'accepted', 'USD', 180000, 120000, now() + interval '7 days', $3, $3, now(), now(), now())`,
        [versionId, quoteId, opsId],
      )

      await pool.query(
        `INSERT INTO quote_acceptances (id, quote_request_id, quote_version_id, company_id, accepted_by_id, accepted_total_minor, accepted_estimated_cost_minor, currency, accepted_at)
         VALUES ($1, $2, $3, $4, $5, 180000, 120000, 'USD', now())`,
        [acceptanceId, quoteId, versionId, companyId, customerId],
      )

      await pool.query(
        `INSERT INTO bookings (id, reference, quote_request_id, quote_acceptance_id, company_id, status, service, origin, destination, currency, agreed_selling_minor, estimated_cost_minor, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'awaiting_carrier_confirmation', 'Ocean freight', 'Lagos, Nigeria', 'Rotterdam, Netherlands', 'USD', 180000, 120000, now(), now())`,
        [bookingId, `BK-E2E-${unique}`, quoteId, acceptanceId, companyId],
      )

      // 1. Operations staff signs in, completes TOTP enrollment, and confirms the booking
      const opsContext = await browser.newContext()
      const opsPage = await opsContext.newPage()
      await signInViaUi(opsPage, opsEmail, password, /\/two-factor-setup/)
      const totpUri = await opsPage.evaluate(async (pwd) => {
        const res = await fetch("/api/auth/two-factor/enable", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ password: pwd, issuer: "ShipSwift" }),
        })
        if (!res.ok) {
          throw new Error(`two-factor enable failed: ${res.status}`)
        }
        const data = (await res.json()) as { totpURI: string }
        return data.totpURI
      }, password)
      const totpCode = generateTotpFromUri(totpUri)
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

      await opsPage.goto(`/admin/bookings/${bookingId}`)
      await expect(opsPage.getByText(`BK-E2E-${unique}`)).toBeVisible()
      await opsPage.getByLabel("Carrier partner").selectOption(carrierId)
      await opsPage.getByLabel("Carrier booking reference").fill(`CAR-E2E-${unique}`)
      await opsPage.getByRole("button", { name: /Confirm booking & create shipment/i }).click()

      await expect(opsPage.getByText(/Carrier confirmation recorded/i)).toBeVisible()
      const shipmentLink = opsPage.getByRole("link", { name: /Open shipment SS-/i })
      await expect(shipmentLink).toBeVisible()
      const shipmentHref = (await shipmentLink.getAttribute("href")) ?? ""
      const shipmentId = shipmentHref.split("/").pop() ?? ""
      const shipmentRefText = (await shipmentLink.textContent()) ?? ""
      const shipmentReference = shipmentRefText.replace("Open shipment ", "").trim()

      // 2. Staff records milestone on /admin/shipments/[shipmentId]/update
      await opsPage.goto(`/admin/shipments/${shipmentId}/update`)
      await opsPage.getByLabel("Milestone status").selectOption("in_transit")
      await opsPage.getByLabel("Milestone title").fill("Departed Lagos container terminal")
      await opsPage.getByLabel("Location").fill("Apapa Port")
      await opsPage.getByRole("button", { name: /Save shipment milestone/i }).click()
      await expect(opsPage.getByText(/Milestone event recorded/i)).toBeVisible()

      // 3. Staff records complete delivery on /admin/shipments/[shipmentId]/delivery
      await opsPage.goto(`/admin/shipments/${shipmentId}/delivery`)
      await opsPage.getByLabel("Received by").fill("Bram Receiver")
      await opsPage.getByLabel("Expected packages").fill("10")
      await opsPage.getByLabel("Observed packages").fill("10")
      await opsPage.getByRole("button", { name: /Record delivery handoff/i }).click()
      await expect(opsPage.getByText(/Complete undamaged delivery recorded/i)).toBeVisible()
      await opsContext.close()

      // 4. Customer signs in and verifies shipment + notifications + Axe check
      await signInViaUi(page, customerEmail, password, /\/client\//)
      await page.goto(`/client/shipments/${shipmentId}`)
      await expect(page.getByText("Departed Lagos container terminal")).toBeVisible()
      await expect(page.getByText("Bram Receiver", { exact: true })).toBeVisible()
      const axeClientShipment = await new AxeBuilder({ page }).analyze()
      expect(axeClientShipment.violations).toEqual([])

      await page.goto("/client/notifications")
      await expect(page.getByText(shipmentReference).first()).toBeVisible()

      // 5. Public guest tracking lookup on /tracking (fresh unauthenticated context)
      const guestContext = await browser.newContext()
      const guestPage = await guestContext.newPage()
      await guestPage.goto("/tracking")
      const axeTracking = await new AxeBuilder({ page: guestPage }).analyze()
      expect(axeTracking.violations).toEqual([])

      await guestPage.getByLabel("Shipment tracking reference").fill(shipmentReference)
      await guestPage.getByRole("button", { name: /Track shipment/i }).click()
      await expect(guestPage.getByText("Departed Lagos container terminal")).toBeVisible()
      await expect(guestPage.getByText(`R3 E2E Logistics ${unique}`)).toHaveCount(0)
      await guestContext.close()
    } finally {
      await pool.query(
        `DELETE FROM outbox_events
         WHERE aggregate_id IN (
           SELECT id::text FROM bookings WHERE company_id = $1
           UNION ALL
           SELECT id::text FROM shipments WHERE company_id = $1
           UNION ALL
           SELECT id::text FROM quote_requests WHERE company_id = $1
           UNION ALL
           SELECT id::text FROM booking_change_requests WHERE company_id = $1
           UNION ALL
           SELECT id::text FROM exception_items WHERE company_id = $1
         )`,
        [companyId],
      )
      await pool.query(`DELETE FROM claims WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM audit_events WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM exception_items WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM notifications WHERE company_id = $1 OR user_id IN ($2, $3)`, [
        companyId,
        customerId,
        opsId,
      ])
      await pool.query(`DELETE FROM booking_change_requests WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM addresses WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM shipments WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM bookings WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM quote_acceptances WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM quote_requests WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM carriers WHERE id = $1`, [carrierId])
      await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId])
      await pool.query(`DELETE FROM "user" WHERE id IN ($1, $2)`, [customerId, opsId])
      await pool.end()
    }
  })
})
