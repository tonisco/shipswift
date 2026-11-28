import { ServiceLandingView } from "@/components/public-sections"
import { SERVICE_LANDINGS } from "@/lib/public-content"

export default function OceanFreightPage() {
  return <ServiceLandingView config={SERVICE_LANDINGS["ocean-freight"]!} />
}
