import type { CarrierBookingGateway } from "../modules/fulfilment/application/ports"
import { ManualCarrierGateway } from "../modules/fulfilment/infrastructure/manual-carrier-gateway"
import { PrismaFulfilmentRepository } from "../modules/fulfilment/infrastructure/prisma-fulfilment-repository"

export function createFulfilmentRepo(): PrismaFulfilmentRepository {
  return new PrismaFulfilmentRepository()
}

export function createCarrierBookingGateway(): CarrierBookingGateway {
  return new ManualCarrierGateway()
}
