import { PortalInvoicesPage } from "@/components/portal-documents-billing-routes"

export default function ClientInvoicesRoute({
  searchParams,
}: {
  readonly searchParams: Promise<{ q?: string; status?: string }>
}) {
  return <PortalInvoicesPage portal="client" searchParams={searchParams} />
}
