import { Suspense } from "react"

import { AuthShell } from "@/components/auth-shell"
import { RecoveryCodesView } from "@/components/two-factor-forms"

export default function RecoveryCodesPage() {
  return (
    <AuthShell
      eyebrow="Backup codes"
      title="A way back in."
      intro="Keep your single-use recovery codes stored offline in case you lose access to your authenticator."
    >
      <Suspense
        fallback={<p className="text-sm text-muted-foreground">Loading recovery codes...</p>}
      >
        <RecoveryCodesView />
      </Suspense>
    </AuthShell>
  )
}
