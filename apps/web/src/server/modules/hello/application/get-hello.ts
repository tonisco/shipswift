import { createGreeting, type Greeting } from "../domain/greeting"
import type { GreetingClock } from "./ports/greeting-clock"

/**
 * Application use case that produces a greeting using the injected clock port.
 */
export function getHello(clock: GreetingClock, name?: string): Greeting {
  return createGreeting(name, clock.nowIso())
}
