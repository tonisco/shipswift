import { ServiceLandingView } from "@/components/public-sections"
import { SERVICE_LANDINGS } from "@/lib/public-content"

export default function AirFreightPage() {
  return <ServiceLandingView config={SERVICE_LANDINGS["air-freight"]!} />
}
