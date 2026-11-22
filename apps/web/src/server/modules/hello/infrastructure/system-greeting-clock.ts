import "server-only"

import type { GreetingClock } from "../application/ports/greeting-clock"

export const systemGreetingClock: GreetingClock = {
  nowIso: () => new Date().toISOString(),
}
