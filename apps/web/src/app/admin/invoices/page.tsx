import { PortalInvoicesPage } from "@/components/portal-documents-billing-routes"

export default function AdminInvoicesRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{ q?: string; status?: string }>
}) {
  return <PortalInvoicesPage portal="admin" searchParams={searchParams} />
}
