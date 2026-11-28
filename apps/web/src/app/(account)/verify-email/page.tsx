import { Suspense } from "react"

import { VerifyEmailView } from "@/components/auth-forms"
import { AuthShell } from "@/components/auth-shell"

export default function VerifyEmailPage() {
  return (
    <AuthShell
      eyebrow="Email verification"
      title="Confirm your email address."
      intro="Verify your work email to unlock company onboarding and team invitations."
    >
      <Suspense
        fallback={<p className="text-sm text-muted-foreground">Checking verification...</p>}
      >
        <VerifyEmailView />
      </Suspense>
    </AuthShell>
  )
}
