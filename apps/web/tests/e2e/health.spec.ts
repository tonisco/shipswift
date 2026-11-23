import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

test.describe("R0 foundation smoke checks", () => {
  test("renders public landing page without accessibility violations", async ({ page }) => {
    await page.goto("/")
    await expect(
      page.getByRole("heading", { name: "ShipSwift Next.js & DDD Workspace" }),
    ).toBeVisible()

    const results = await new AxeBuilder({ page }).analyze()
    expect(results.violations).toEqual([])
  })

  test("returns ok from GET /api/v1/health", async ({ request }) => {
    const response = await request.get("/api/v1/health")
    expect(response.status()).toBe(200)

    const body = (await response.json()) as { data?: { status?: string; timestamp?: string } }
    expect(body.data?.status).toBe("ok")
    expect(typeof body.data?.timestamp).toBe("string")
  })
})
