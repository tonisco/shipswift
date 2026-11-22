import type { GreetingClock } from "@/server/modules/hello/application/ports/greeting-clock"

export function createFakeGreetingClock(fixedIso = "2026-12-07T12:00:00.000Z"): GreetingClock {
  return {
    nowIso: () => fixedIso,
  }
}
