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

async function signInStaffWithTwoFactor(page: Page, email: string, password: string) {
  await signInViaUi(page, email, password, /\/two-factor-setup/)
  const totpUri = await page.evaluate(async (pwd) => {
    const res = await fetch("/api/auth/two-factor/enable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ password: pwd, issuer: "ShipSwift" }),
    })
    if (!res.ok) throw new Error(`2FA enable failed: ${res.status}`)
    const data = (await res.json()) as { totpURI: string }
    return data.totpURI
  }, password)
  const code = generateTotpFromUri(totpUri)
  const verified = await page.evaluate(async (totp) => {
    const res = await fetch("/api/auth/two-factor/verify-totp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ code: totp, trustDevice: false }),
    })
    return res.ok
  }, code)
  expect(verified).toBe(true)
}

test.describe("R5 online payments and dual-approved refunds E2E", () => {
  test("completes sandbox online checkout (ignoring fake return params), issues receipt, executes partial two-person refund, and passes Axe checks", async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000)
    const unique = Date.now()
    const customerEmail = `e2e-r5-cust-${unique}@shipswift.example`
    const fin1Email = `e2e-r5-fin1-${unique}@shipswift.example`
    const fin2Email = `e2e-r5-fin2-${unique}@shipswift.example`
    const password = "Password123!"
    const pool = new Pool({ connectionString: process.env.DATABASE_URL })

    const customerId = `e2e-r5-c-${unique}`
    const fin1Id = `e2e-r5-f1-${unique}`
    const fin2Id = `e2e-r5-f2-${unique}`
    const companyId = randomUUID()
    const invoiceId = randomUUID()

    try {
      const passwordHash = await hashPassword(password)

      await pool.query(
        `INSERT INTO "user" (id, name, email, "emailVerified", "twoFactorEnabled", staff_role, "createdAt", "updatedAt")
         VALUES ($1, 'R5 E2E Customer', $2, true, false, 'none', now(), now()),
                ($3, 'R5 E2E Finance Preparer', $4, true, false, 'finance', now(), now()),
                ($5, 'R5 E2E Finance Approver', $6, true, false, 'finance', now(), now())`,
        [customerId, customerEmail, fin1Id, fin1Email, fin2Id, fin2Email],
      )

      await pool.query(
        `INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES ($1, $2, 'credential', $2, $3, now(), now()),
                ($4, $5, 'credential', $5, $3, now(), now()),
                ($6, $7, 'credential', $7, $3, now(), now())`,
        [randomUUID(), customerId, passwordHash, randomUUID(), fin1Id, randomUUID(), fin2Id],
      )

      await pool.query(
        `INSERT INTO companies (id, name, country, default_service, status, created_at, updated_at)
         VALUES ($1, $2, 'Nigeria', 'Ocean freight', 'active', now(), now())`,
        [companyId, `R5 E2E Co ${unique}`],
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
         VALUES ($1, $2, $3, now()), ($4, $5, $3, now())`,
        [randomUUID(), fin1Id, companyId, randomUUID(), fin2Id],
      )

      await pool.query(
        `INSERT INTO invoices (
           id, issuing_entity, invoice_number, company_id, created_by_id, currency, status,
           total_minor, settled_minor, credited_minor, refunded_minor,
           due_date, issued_at, created_at, updated_at
         )
         VALUES ($1, 'ShipSwift Ltd', $2, $3, $4, 'USD', 'issued', 20000, 0, 0, 0, now() + interval '14 days', now(), now(), now())`,
        [invoiceId, `INV-R5E-${unique}`, companyId, fin1Id],
      )

      await pool.query(
        `INSERT INTO invoice_lines (
           id, invoice_id, sort_order, kind, description, quantity, unit_amount_minor, amount_minor, is_customer_visible, created_at
         )
         VALUES ($1, $2, 1, 'customer_charge', 'Ocean Freight FCL', 1, 20000, 20000, true, now())`,
        [randomUUID(), invoiceId],
      )

      // 1. Customer opens invoice -> goes to Pay online
      await signInViaUi(page, customerEmail, password, /\/client\//)
      await page.goto(`/client/invoices/${invoiceId}`)
      await page.getByRole("link", { name: /Pay online/i }).click()
      await expect(page).toHaveURL(new RegExp(`/client/invoices/${invoiceId}/pay`))
      await expect(page.getByRole("button", { name: /Proceed to secure checkout/i })).toBeVisible()

      const payAxe = await new AxeBuilder({ page }).analyze()
      expect(payAxe.violations).toEqual([])

      await page.getByRole("button", { name: /Proceed to secure checkout/i }).click()
      await page.getByRole("link", { name: /Continue to hosted checkout/i }).click()
      await expect(page).toHaveURL(/\/api\/v1\/payments\/sandbox-checkout/)

      // Click fake return-without-completing first (?paid=true) -> server MUST still say awaiting confirmation!
      await page.getByRole("link", { name: /Return without Completing/i }).click()
      await expect(page).toHaveURL(/\/client\/payments\/.*\/pending\?paid=true/)
      await expect(page.getByText(/Awaiting verified provider confirmation/i)).toBeVisible()

      const pendingAxe = await new AxeBuilder({ page }).analyze()
      expect(pendingAxe.violations).toEqual([])

      // Now open checkout again and complete real payment
      await page.getByRole("link", { name: /Open checkout window/i }).click()
      await expect(page).toHaveURL(/\/api\/v1\/payments\/sandbox-checkout/)
      await page.getByRole("button", { name: /Authorize & Pay/i }).click()

      await expect(page).toHaveURL(/\/client\/payments\/.*\/pending$/)
      await expect(page.getByText(/Payment confirmed by provider/i)).toBeVisible()
      await expect(page.getByRole("link", { name: /View official receipt/i })).toBeVisible()

      // Navigate to invoice & request $50.00 partial refund
      await page.goto(`/client/refunds?invoiceId=${invoiceId}`)
      await page.getByLabel(/Requested amount/i).fill("50.00")
      await page
        .getByLabel(/Reason for refund/i)
        .fill("Partial packaging overcharge refund request")
      await page.getByRole("button", { name: /Submit refund request/i }).click()

      await expect(page).toHaveURL(/\/client\/refunds\/.+/)
      const refundId = page.url().split("/refunds/")[1]!.split("?")[0]!

      // 2. Finance preparer signs in (with 2FA enrollment)
      const fin1Ctx = await browser.newContext()
      const fin1Page = await fin1Ctx.newPage()
      await signInStaffWithTwoFactor(fin1Page, fin1Email, password)
      await fin1Page.goto(`/admin/refunds/${refundId}`)
      await expect(
        fin1Page.getByRole("button", { name: /Prepare for second approval/i }),
      ).toBeVisible()

      const refundAxe = await new AxeBuilder({ page: fin1Page }).analyze()
      expect(refundAxe.violations).toEqual([])

      await fin1Page
        .getByLabel(/Preparation note/i)
        .fill("Confirmed $50 partial refund eligibility")
      await fin1Page.getByRole("button", { name: /Prepare for second approval/i }).click()
      await expect(fin1Page.getByText(/Two-person approval enforced/i)).toBeVisible()
      await fin1Ctx.close()

      // 3. Second distinct finance approver approves and executes refund
      const fin2Ctx = await browser.newContext()
      const fin2Page = await fin2Ctx.newPage()
      await signInStaffWithTwoFactor(fin2Page, fin2Email, password)
      await fin2Page.goto(`/admin/refunds/${refundId}`)
      await fin2Page.getByLabel(/Approval note/i).fill("Approved USD 50.00 disbursement")
      await fin2Page.getByRole("button", { name: /Approve refund USD 50\.00/i }).click()
      await expect(fin2Page.getByText(/status is now succeeded/i)).toBeVisible()

      await fin2Page.goto(`/admin/invoices/${invoiceId}`)
      await expect(fin2Page.getByText(/Refunded USD 50\.00/i)).toBeVisible()
      await expect(fin2Page.getByText(/partially paid/i)).toBeVisible()
      const payouts = await pool.query(
        `SELECT r.provider,r.provider_refund_id,p.refunded_minor FROM refund_transactions r JOIN payment_attempts p ON p.id=r.payment_attempt_id WHERE r.refund_request_id=$1`,
        [refundId],
      )
      expect(payouts.rows).toEqual([
        {
          provider: "sandbox",
          provider_refund_id: expect.stringMatching(/^sbx_rfd_/),
          refunded_minor: 5000,
        },
      ])
      await fin2Ctx.close()
    } finally {
      await pool.query(`DELETE FROM refund_transactions WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM refund_requests WHERE company_id = $1`, [companyId])
      await pool.query(
        `DELETE FROM payment_events WHERE payment_attempt_id IN (SELECT id FROM payment_attempts WHERE company_id = $1)`,
        [companyId],
      )
      await pool.query(`DELETE FROM payment_attempts WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM receipts WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM settlements WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM invoices WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM notifications WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM staff_assignments WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM company_memberships WHERE company_id = $1`, [companyId])
      await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId])
      await pool.query(`DELETE FROM audit_events WHERE actor_id IN ($1, $2, $3)`, [
        customerId,
        fin1Id,
        fin2Id,
      ])
      await pool.query(`DELETE FROM "user" WHERE id IN ($1, $2, $3)`, [customerId, fin1Id, fin2Id])
      await pool.end()
    }
  })
})
