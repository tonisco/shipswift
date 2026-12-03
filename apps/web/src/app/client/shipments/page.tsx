import { PortalShipmentsPage } from "@/components/portal-fulfilment-routes"

export default function ClientShipmentsRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{ q?: string }>
}) {
  return <PortalShipmentsPage portal="client" searchParams={searchParams} />
}
