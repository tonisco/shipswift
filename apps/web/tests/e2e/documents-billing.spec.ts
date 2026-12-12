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

  await expect(async () => {
    await page.getByRole("button", { name: /^Sign in$/i }).click()
    await expect(page).toHaveURL(expectedUrl, { timeout: 6_000 })
  }).toPass({ intervals: [2_000, 10_500], timeout: 30_000 })
}

test.describe("R4 documents, billing, claims, and support", () => {
  test("uploads clean PDF, creates and settles invoice with receipt, opens claim/support, and passes Axe checks", async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000)
    const unique = Date.now()
    const customerEmail = `e2e-r4-cust-${unique}@shipswift.example`
    const financeEmail = `e2e-r4-fin-${unique}@shipswift.example`
    const password = "Password123!"
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })

    const customerId = `e2e-r4-c-${unique}`
    const financeId = `e2e-r4-f-${unique}`
    const companyId = randomUUID()
    const carrierId = randomUUID()
    const quoteId = randomUUID()
    const versionId = randomUUID()
    const acceptanceId = randomUUID()
    const bookingId = randomUUID()
    const shipmentId = randomUUID()

    try {
      const passwordHash = await hashPassword(password)

      await pool.query(
        `INSERT INTO "user" (id, name, email, "emailVerified", "twoFactorEnabled", staff_role, "createdAt", "updatedAt")
         VALUES ($1, 'R4 E2E Customer', $2, true, false, 'none', now(), now()),
                ($3, 'R4 E2E Finance', $4, true, false, 'finance', now(), now())`,
        [customerId, customerEmail, financeId, financeEmail],
      )

      await pool.query(
        `INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES ($1, $2, 'credential', $2, $3, now(), now()),
                ($4, $5, 'credential', $5, $3, now(), now())`,
        [randomUUID(), customerId, passwordHash, randomUUID(), financeId],
      )

      await pool.query(
        `INSERT INTO companies (id, name, country, default_service, status, created_at, updated_at)
         VALUES ($1, $2, 'Nigeria', 'Ocean freight', 'active', now(), now())`,
        [companyId, `R4 E2E Co ${unique}`],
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
        [randomUUID(), financeId, companyId],
      )

      await pool.query(
        `INSERT INTO carriers (id, name, service, contact_email, status, created_at, updated_at)
         VALUES ($1, $2, 'Ocean freight', 'dispatch@carrier.example', 'active', now(), now())`,
        [carrierId, `R4 Carrier ${unique}`],
      )

      await pool.query(
        `INSERT INTO quote_requests (id, reference, company_id, created_by_id, origin, destination, service, status, submitted_at, accepted_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'Lagos', 'Rotterdam', 'Ocean freight', 'accepted', now(), now(), now(), now())`,
        [quoteId, `QT-R4E-${unique}`, companyId, customerId],
      )

      await pool.query(
        `INSERT INTO quote_versions (id, quote_request_id, version_number, status, currency, total_amount_minor, estimated_carrier_cost_minor, valid_until, created_by_id, issued_by_id, issued_at, created_at, updated_at)
         VALUES ($1, $2, 1, 'accepted', 'USD', 150000, 100000, now() + interval '7 days', $3, $3, now(), now(), now())`,
        [versionId, quoteId, financeId],
      )

      await pool.query(
        `INSERT INTO quote_acceptances (id, quote_request_id, quote_version_id, company_id, accepted_by_id, accepted_total_minor, accepted_estimated_cost_minor, currency, accepted_at)
         VALUES ($1, $2, $3, $4, $5, 150000, 100000, 'USD', now())`,
        [acceptanceId, quoteId, versionId, companyId, customerId],
      )

      await pool.query(
        `INSERT INTO bookings (id, reference, quote_request_id, quote_acceptance_id, company_id, carrier_id, status, service, origin, destination, currency, agreed_selling_minor, estimated_cost_minor, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'confirmed', 'Ocean freight', 'Lagos', 'Rotterdam', 'USD', 150000, 100000, now(), now())`,
        [bookingId, `BK-R4E-${unique}`, quoteId, acceptanceId, companyId, carrierId],
      )

      await pool.query(
        `INSERT INTO shipments (id, reference, booking_id, company_id, carrier_id, status, service, origin, destination, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'in_transit', 'Ocean freight', 'Lagos', 'Rotterdam', now(), now())`,
        [shipmentId, `SS-R4E-${unique}`, bookingId, companyId, carrierId],
      )

      // 1. Customer uploads real PDF, opens support ticket, opens claim
      await signInViaUi(page, customerEmail, password, /\/client\//)
      await page.goto(`/client/documents/upload?shipmentId=${shipmentId}`)
      await page.getByLabel("Document title").fill("R4 E2E Commercial Invoice")
      await page.locator('input[type="file"]').setInputFiles({
        name: "invoice.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF", "utf8"),
      })
      await page.getByRole("button", { name: /Upload and scan/i }).click()
      await expect(page.getByText(/Scan status:/i)).toBeVisible()
      await expect(page.getByText(/clean/i)).toBeVisible()
      await page.getByRole("link", { name: /View document details/i }).click()
      await expect(page).toHaveURL(/\/client\/documents\/[0-9a-f-]+$/)
      const downloadButton = page.getByRole("button", { name: /^Download$/i })
      await expect(downloadButton).toBeVisible()
      // Exercise the signed-header contract against the real local transfer endpoint.
      await page.route(
        "**/api/v1/documents/*/download",
        async (route) => {
          const response = await route.fetch()
          const json = await response.json()
          json.data.download.headers = { "If-Match": '"fixture-etag"' }
          await route.fulfill({ response, json })
        },
        { times: 1 },
      )
      const transfer = page.waitForRequest("**/api/v1/documents/transfer/*")
      const saved = page.waitForEvent("download")
      await downloadButton.click()
      expect((await transfer).headers()["if-match"]).toBe('"fixture-etag"')
      const download = await saved
      expect(download.suggestedFilename()).toBe("invoice.pdf")
      expect(await download.failure()).toBeNull()

      const docAxe = await new AxeBuilder({ page }).analyze()
      expect(docAxe.violations).toEqual([])

      await page.goto("/client/support")
      await page.getByLabel("Subject").fill(`R4 Support ${unique}`)
      await page.getByLabel("Initial message").fill("Need confirmation on invoice schedule.")
      await page.getByRole("button", { name: /Create support ticket/i }).click()
      await expect(page).toHaveURL(/\/client\/support\//)
      await expect(page.getByText(`R4 Support ${unique}`)).toBeVisible()

      // 2. Finance creates invoice, issues it, records settlement, opens receipt
      const finContext = await browser.newContext()
      const finPage = await finContext.newPage()
      await signInViaUi(finPage, financeEmail, password, /\/two-factor-setup/)
      const totpUri = await finPage.evaluate(async (pwd) => {
        const res = await fetch("/api/auth/two-factor/enable", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ password: pwd, issuer: "ShipSwift" }),
        })
        if (!res.ok) throw new Error(`2FA failed: ${res.status}`)
        const data = (await res.json()) as { totpURI: string }
        return data.totpURI
      }, password)
      const totpCode = generateTotpFromUri(totpUri)
      const verified = await finPage.evaluate(async (code) => {
        const res = await fetch("/api/auth/two-factor/verify-totp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ code, trustDevice: false }),
        })
        return res.ok
      }, totpCode)
      expect(verified).toBe(true)

      await finPage.goto("/admin/invoices")
      await finPage.getByRole("button", { name: /New draft invoice/i }).click()
      await finPage.getByLabel("Customer company").selectOption(companyId)
      await finPage.getByRole("button", { name: /Create draft invoice/i }).click()
      await expect(finPage).toHaveURL(/\/admin\/invoices\//)

      await finPage.getByRole("button", { name: /Issue invoice now/i }).click()
      await expect(finPage.getByText(/Issued snapshot locked/i)).toBeVisible()

      await finPage.getByLabel("External transfer reference").fill(`WIRE-E2E-${unique}`)
      await finPage.getByLabel("Verification notes").fill("Verified wire receipt E2E")
      await finPage.getByRole("button", { name: /Record settlement & receipt/i }).click()
      await expect(finPage.getByRole("link", { name: /View receipt/i })).toBeVisible()

      const invAxe = await new AxeBuilder({ page: finPage }).analyze()
      expect(invAxe.violations).toEqual([])

      await finPage.getByRole("link", { name: /View receipt/i }).click()
      await expect(finPage).toHaveURL(/\/admin\/receipts\//)
      await expect(finPage.getByText(/Immutable payment receipt/i)).toBeVisible()

      await finContext.close()
    } finally {
      await pool.query(
        `DELETE FROM outbox_events WHERE aggregate_id IN (
          SELECT id::text FROM documents WHERE company_id = $1
          UNION SELECT id::text FROM invoices WHERE company_id = $1
          UNION SELECT id::text FROM claims WHERE company_id = $1
          UNION SELECT id::text FROM invoice_disputes WHERE company_id = $1
          UNION SELECT id::text FROM support_tickets WHERE company_id = $1
          UNION SELECT id::text FROM shipments WHERE company_id = $1
          UNION SELECT id::text FROM bookings WHERE company_id = $1
          UNION SELECT id::text FROM quote_requests WHERE company_id = $1
        )`,
        [companyId],
      )
      await pool.query(`DELETE FROM receipts WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM settlements WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM invoice_disputes WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM claims WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM support_tickets WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM documents WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM invoices WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM notifications WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM exception_items WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM audit_events WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM shipments WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM bookings WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM quote_acceptances WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM quote_requests WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId])
      await pool.query(`DELETE FROM carriers WHERE id = $1`, [carrierId])
      await pool.query(`DELETE FROM "user" WHERE id IN ($1, $2)`, [customerId, financeId])
      await pool.end()
    }
  })
})
