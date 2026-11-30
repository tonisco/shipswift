import type { QuotesRepository } from "../modules/quotes/application/ports"
import { PrismaQuotesRepository } from "../modules/quotes/infrastructure/prisma-quotes-repository"

export function createQuotesRepo(): QuotesRepository {
  return new PrismaQuotesRepository()
}
