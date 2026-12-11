import { PortalClaimDetailPage } from "@/components/portal-documents-billing-routes"

export default function AdminClaimDetailRoute({
  params,
}: {
  readonly params: Promise<{ claimId: string }>
}) {
  return <PortalClaimDetailPage portal="admin" params={params} />
}
