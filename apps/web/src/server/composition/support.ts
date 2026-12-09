import type { SupportRepository } from "../modules/support/application/ports"
import { PrismaSupportRepository } from "../modules/support/infrastructure/prisma-support-repository"

export function createSupportRepo(): SupportRepository {
  return new PrismaSupportRepository()
}
