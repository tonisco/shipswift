import { type ReactNode, Suspense } from "react"

import { requirePortalActor } from "@/server/auth/portal-guard"
import type { ActorSessionContext } from "@/server/modules/identity/domain/access"

import { WorkspaceShell } from "./workspace-shell"

async function PortalFrameInner({
  portal,
  nextPath,
  title,
  subtitle,
  render,
}: {
  readonly portal: "client" | "admin"
  readonly nextPath: string
  readonly title: string
  readonly subtitle: string
  readonly render: (actor: ActorSessionContext) => ReactNode | Promise<ReactNode>
}) {
  const actor = await requirePortalActor({ portal, nextPath })
  const content = await render(actor)

  return (
    <WorkspaceShell
      portal={portal}
      userName={actor.name}
      userEmail={actor.email}
      staffRole={actor.staffRole}
      activeCompanyId={actor.activeCompanyId}
      memberships={actor.memberships.map((m) => ({
        companyId: m.companyId,
        companyName: m.companyName,
        role: m.role,
      }))}
      title={title}
      subtitle={subtitle}
    >
      {content}
    </WorkspaceShell>
  )
}

export function PortalPageFrame(props: {
  readonly portal: "client" | "admin"
  readonly nextPath: string
  readonly title: string
  readonly subtitle: string
  readonly render: (actor: ActorSessionContext) => ReactNode | Promise<ReactNode>
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-surface text-sm font-medium text-muted-foreground">
          Loading workspace...
        </div>
      }
    >
      <PortalFrameInner {...props} />
    </Suspense>
  )
}
