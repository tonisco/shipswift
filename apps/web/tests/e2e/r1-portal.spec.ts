import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

test.describe("R1 public site and account onboarding journeys", () => {
  test("renders public R1 pages cleanly and submits a contact inquiry", async ({ page }) => {
    for (const route of ["/", "/services", "/ocean-freight", "/resources", "/app", "/privacy"]) {
      await page.goto(route)
      const axeResults = await new AxeBuilder({ page }).analyze()
      expect(axeResults.violations).toEqual([])
    }

    await page.goto("/contact?service=Air%20freight")
    await page.getByLabel("Your name").fill("E2E Shipper")
    await page.getByLabel("Work email").fill("e2e@northstar.example")
    await page.getByLabel("Company").fill("Northstar E2E")
    await page
      .getByLabel("Your message")
      .fill("Need weekly air freight planning from Lagos to London.")
    await page.getByRole("button", { name: /Send inquiry/i }).click()

    await expect(page.getByText(/Inquiry received by ShipSwift operations/i)).toBeVisible()
  })

  test("redirects unauthenticated portal visit to login, signs up, onboards company, and persists across reload", async ({
    page,
  }) => {
    const unique = Date.now()
    const email = `e2e-user-${unique}@shipswift.example`

    await page.goto("/client/settings/company")
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/signup")
    await page.getByLabel("Full name").fill("E2E Founder")
    await page.getByLabel("Work email").fill(email)
    await page.getByLabel("Password", { exact: true }).fill("Password123!")
    await page.getByRole("checkbox").check()
    await page.getByRole("button", { name: /Create account/i }).click()

    await expect(page).toHaveURL(/\/onboarding/)

    await page.getByLabel("Business name").fill(`E2E Freight ${unique}`)
    await page.getByLabel("Country").fill("United Kingdom")
    await page.getByRole("button", { name: /Continue/i }).click()
    await page.getByRole("button", { name: /Continue/i }).click()
    await page.getByRole("button", { name: /Create company workspace/i }).click()

    await expect(page).toHaveURL(/\/client\/settings\/company/)
    await expect(page.getByLabel("Company name")).toHaveValue(`E2E Freight ${unique}`)

    await page.reload()
    await expect(page.getByLabel("Company name")).toHaveValue(`E2E Freight ${unique}`)
  })
})
