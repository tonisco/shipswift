import { PortalClaimDetailPage } from "@/components/portal-documents-billing-routes"

export default function ClientClaimDetailRoute({
  params,
}: {
  readonly params: Promise<{ claimId: string }>
}) {
  return <PortalClaimDetailPage portal="client" params={params} />
}
