import type {
  CarrierBookingGateway,
  CarrierReservationRequest,
  CarrierReservationResult,
  CarrierTrackingGateway,
} from "../application/ports"

/**
 * Explicit manual operations carrier adapter for R3 pilot before automated carrier APIs are integrated.
 */
export class ManualCarrierGateway implements CarrierBookingGateway, CarrierTrackingGateway {
  readonly provider = "manual_operations"

  async confirmManualReservation(
    input: CarrierReservationRequest,
  ): Promise<CarrierReservationResult> {
    return {
      accepted: true,
      carrierReference: input.carrierReference,
      mode: "manual_operations",
      recordedAt: new Date(),
    }
  }

  getManualTrackingNote(carrierReference: string): string {
    return `Manual carrier tracking reference ${carrierReference}`
  }
}
