import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

test.describe("R0 foundation smoke checks", () => {
  test("renders public landing page without accessibility violations", async ({ page }) => {
    await page.goto("/")
    await expect(
      page.getByRole("heading", { name: "Business shipping with clarity and forward movement." }),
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

  test("returns ready from GET /api/v1/ready when database is connected", async ({ request }) => {
    const response = await request.get("/api/v1/ready")
    expect(response.status()).toBe(200)

    const body = (await response.json()) as {
      data?: { status?: string; database?: string; timestamp?: string }
    }
    expect(body.data?.status).toBe("ready")
    expect(body.data?.database).toBe("connected")
    expect(typeof body.data?.timestamp).toBe("string")
  })
})
