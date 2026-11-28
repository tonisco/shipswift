import { Suspense } from "react"

import { AuthShell } from "@/components/auth-shell"
import { RecoveryCodeForm } from "@/components/two-factor-forms"

export default function RecoveryCodePage() {
  return (
    <AuthShell
      eyebrow="Account recovery"
      title="Use a recovery code."
      intro="Enter one unused backup recovery code to complete two-factor verification for this session."
    >
      <Suspense
        fallback={<p className="text-sm text-muted-foreground">Loading recovery form...</p>}
      >
        <RecoveryCodeForm />
      </Suspense>
    </AuthShell>
  )
}
