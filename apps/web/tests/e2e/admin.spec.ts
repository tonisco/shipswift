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

test.describe("R6 config_admin, reporting, and integration console E2E", () => {
  test("manages carriers, rate rules preview, service areas, templates, integrations, and scoped operations/finance reports with clean Axe checks", async ({
    browser,
    page,
  }) => {
    test.setTimeout(120_000)
    const connectionString = process.env.DATABASE_URL
    expect(connectionString).toBeTruthy()
    const pool = new Pool({ connectionString })

    const suffix = randomUUID().slice(0, 6).toUpperCase()
    const password = "Password123!"
    const configEmail = `e2e-cfg-${suffix.toLowerCase()}@shipswift.example`
    const opsEmail = `e2e-ops-r6-${suffix.toLowerCase()}@shipswift.example`
    const financeEmail = `e2e-fin-r6-${suffix.toLowerCase()}@shipswift.example`

    const companyId = randomUUID()
    const configUserId = randomUUID()
    const opsUserId = randomUUID()
    const financeUserId = randomUUID()
    const templateId = randomUUID()

    try {
      const passwordHash = await hashPassword(password)
      await pool.query(
        `INSERT INTO companies (id, name, country, default_service, status, created_at, updated_at)
         VALUES ($1, $2, 'Nigeria', 'Air freight', 'active', NOW(), NOW())`,
        [companyId, `E2E R6 Co ${suffix}`],
      )

      for (const staff of [
        { id: configUserId, email: configEmail, name: "E2E Config Admin", role: "config_admin" },
        { id: opsUserId, email: opsEmail, name: "E2E Ops User", role: "operations" },
        { id: financeUserId, email: financeEmail, name: "E2E Finance User", role: "finance" },
      ]) {
        await pool.query(
          `INSERT INTO "user" (id, name, email, "emailVerified", "twoFactorEnabled", staff_role, "createdAt", "updatedAt")
           VALUES ($1, $2, $3, true, false, $4::"StaffRole", NOW(), NOW())`,
          [staff.id, staff.name, staff.email, staff.role],
        )
        await pool.query(
          `INSERT INTO "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
           VALUES ($1, $2, 'credential', $2, $3, NOW(), NOW())`,
          [randomUUID(), staff.id, passwordHash],
        )
      }

      for (const assignedUserId of [opsUserId, financeUserId]) {
        await pool.query(
          `INSERT INTO staff_assignments (id, user_id, company_id, created_at)
           VALUES ($1, $2, $3, NOW())`,
          [randomUUID(), assignedUserId, companyId],
        )
      }

      await pool.query(
        `INSERT INTO notification_templates (id, template_key, name, channel, status, active_version_number, updated_by_id, created_at, updated_at)
         VALUES ($1, $2, $3, 'email', 'active', 1, $4, NOW(), NOW())`,
        [templateId, `e2e.tpl.${suffix.toLowerCase()}`, `E2E Template ${suffix}`, configUserId],
      )
      await pool.query(
        `INSERT INTO template_versions (id, template_id, version_number, status, subject_template, body_template, variables, created_by_id, published_by_id, published_at, created_at)
         VALUES ($1, $2, 1, 'published', 'Hello {{name}}', 'Shipment {{ref}} ready.', '["name","ref"]'::jsonb, $3, $3, NOW(), NOW())`,
        [randomUUID(), templateId, configUserId],
      )

      // Sign in config_admin with 2FA
      await signInStaffWithTwoFactor(page, configEmail, password)

      // 1. /admin/carriers + Axe check
      await page.goto("/admin/carriers")
      await expect(page.getByRole("heading", { name: "Carriers", exact: true })).toBeVisible()
      let axe = await new AxeBuilder({ page }).analyze()
      expect(axe.violations).toEqual([])

      await page.getByLabel("Carrier name").fill(`Apex Air ${suffix}`)
      await page.getByRole("button", { name: "Add carrier" }).click()
      await expect(page.getByRole("cell", { name: `Apex Air ${suffix}` })).toBeVisible()

      // 2. /admin/rate-rules + create + preview + Axe check
      await page.goto("/admin/rate-rules")
      await expect(page.getByRole("heading", { name: /Rate rules/i, level: 1 })).toBeVisible()
      await page.getByLabel("Code").fill(`E2E-RR-${suffix}`)
      await page.getByLabel("Rule name").fill(`E2E Tariff ${suffix}`)
      await page.getByLabel("Origin zone").first().fill(`Orig-${suffix}`)
      await page.getByLabel("Destination zone").first().fill(`Dest-${suffix}`)
      await page.getByRole("button", { name: "Create & activate rate rule" }).click()
      await expect(page.getByText(`E2E-RR-${suffix}`, { exact: true }).first()).toBeVisible()

      await page.getByLabel("Origin zone").nth(1).fill(`Orig-${suffix}`)
      await page.getByLabel("Destination zone").nth(1).fill(`Dest-${suffix}`)
      await page.getByRole("button", { name: "Calculate rate preview" }).click()
      await expect(page.getByText(/Customer Total/i)).toBeVisible()
      axe = await new AxeBuilder({ page }).analyze()
      expect(axe.violations).toEqual([])

      // 3. /admin/service-areas + create + Axe check
      await page.goto("/admin/service-areas")
      await expect(page.getByRole("heading", { name: "Service areas", exact: true })).toBeVisible()
      await page.getByLabel("Code").fill(`E2E-SA-${suffix}`)
      await page.getByLabel("Corridor name").fill(`E2E Corridor ${suffix}`)
      await page.getByRole("button", { name: "Add service corridor" }).click()
      await expect(page.getByText(`E2E-SA-${suffix}`, { exact: true }).first()).toBeVisible()
      axe = await new AxeBuilder({ page }).analyze()
      expect(axe.violations).toEqual([])

      // 4. /admin/notification-templates + publish + test + Axe check
      await page.goto("/admin/notification-templates")
      await expect(
        page.getByRole("heading", { name: "Notification templates", exact: true }),
      ).toBeVisible()
      await page.getByRole("button", { name: new RegExp(`E2E Template ${suffix}`) }).click()
      await page.getByLabel("Subject template").fill(`Updated ${suffix} {{ref}}`)
      await page.getByRole("button", { name: "Publish new template version" }).click()
      await expect(page.getByText(/Published version v2/i)).toBeVisible()
      await page.getByLabel("Verified staff email").fill(opsEmail)
      await page.getByRole("button", { name: "Send test email" }).click()
      await expect(page.getByText(/Dispatched verified staff test/i)).toBeVisible()
      axe = await new AxeBuilder({ page }).analyze()
      expect(axe.violations).toEqual([])

      // 5. /admin/integrations + inspect + Axe check
      await page.goto("/admin/integrations")
      await expect(
        page.getByRole("heading", { name: "Integration health", exact: true }),
      ).toBeVisible()
      await page.getByRole("button", { name: "Inspect events" }).first().click()
      await expect(page.getByRole("heading", { name: "Sanitized event inspector" })).toBeVisible()
      axe = await new AxeBuilder({ page }).analyze()
      expect(axe.violations).toEqual([])

      // 6. Verify config_admin is blocked from /admin/reports
      await page.goto("/admin/reports")
      await expect(page).toHaveURL(/\/access-denied/)

      // 7. Sign in finance staff in separate context -> /admin/reports + request CSV export
      const finContext = await browser.newContext()
      const finPage = await finContext.newPage()
      await signInStaffWithTwoFactor(finPage, financeEmail, password)
      await finPage.goto("/admin/reports")
      await expect(
        finPage.getByRole("heading", { name: "Reports & exports", exact: true }),
      ).toBeVisible()
      await expect(finPage.getByText("Reconciliation by currency")).toBeVisible()
      await finPage.getByRole("button", { name: /Export finance CSV/i }).click()
      await expect(finPage.getByText(/Queued private CSV export/i)).toBeVisible()
      const finAxe = await new AxeBuilder({ page: finPage }).analyze()
      expect(finAxe.violations).toEqual([])
      await finContext.close()

      // 8. Sign in operations staff -> /admin/reports
      const opsContext = await browser.newContext()
      const opsPage = await opsContext.newPage()
      await signInStaffWithTwoFactor(opsPage, opsEmail, password)
      await opsPage.goto("/admin/reports")
      await expect(opsPage.getByText("Operations SLA & exception metrics")).toBeVisible()
      await opsContext.close()
    } finally {
      await pool.query(
        `DELETE FROM outbox_events
         WHERE aggregate_type = 'report_export'
           AND aggregate_id IN (
             SELECT id::text FROM report_exports WHERE requested_by_id = ANY($1::text[])
           )`,
        [[configUserId, opsUserId, financeUserId]],
      )
      await pool.query("DELETE FROM report_exports WHERE requested_by_id = ANY($1::text[])", [
        [configUserId, opsUserId, financeUserId],
      ])
      await pool.query("DELETE FROM rate_rules WHERE code LIKE $1", [`E2E-RR-${suffix}%`])
      await pool.query("DELETE FROM service_areas WHERE code LIKE $1", [`E2E-SA-${suffix}%`])
      await pool.query("DELETE FROM notification_templates WHERE id = $1", [templateId])
      await pool.query("DELETE FROM carriers WHERE name LIKE $1", [`Apex Air ${suffix}%`])
      await pool.query("DELETE FROM staff_assignments WHERE company_id = $1", [companyId])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1::text[])', [
        [configUserId, opsUserId, financeUserId],
      ])
      await pool.query("DELETE FROM companies WHERE id = $1", [companyId])
      await pool.end()
    }
  })
})
