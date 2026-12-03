import { PortalShipmentsPage } from "@/components/portal-fulfilment-routes"

export default function AdminShipmentsRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{ q?: string }>
}) {
  return <PortalShipmentsPage portal="admin" searchParams={searchParams} />
}
