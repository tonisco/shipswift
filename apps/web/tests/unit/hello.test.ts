import { describe, expect, it } from "vitest"

import { healthResponseSchema } from "@/contracts/system"
import { getHello } from "@/server/modules/hello/application/get-hello"
import type { GreetingClock } from "@/server/modules/hello/application/ports/greeting-clock"
import { createGreeting } from "@/server/modules/hello/domain/greeting"

describe("hello domain and use case", () => {
  it("defaults greeting target to ShipSwift when omitted or blank", () => {
    expect(createGreeting(undefined, "2026-12-07T00:00:00.000Z")).toEqual({
      message: "Hello, ShipSwift!",
      issuedAt: "2026-12-07T00:00:00.000Z",
    })
    expect(createGreeting("   ", "2026-12-07T00:00:00.000Z").message).toBe("Hello, ShipSwift!")
  })

  it("uses injected GreetingClock port in getHello use case", () => {
    const fakeClock: GreetingClock = {
      nowIso: () => "2026-12-07T12:00:00.000Z",
    }

    expect(getHello(fakeClock, " Pilot ")).toEqual({
      message: "Hello, Pilot!",
      issuedAt: "2026-12-07T12:00:00.000Z",
    })
  })

  it("validates health response schema contract", () => {
    const parsed = healthResponseSchema.safeParse({
      data: {
        status: "ok",
        timestamp: "2026-12-07T12:00:00.000Z",
      },
    })
    expect(parsed.success).toBe(true)
  })
})
