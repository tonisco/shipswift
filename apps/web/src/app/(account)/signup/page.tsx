import { Suspense } from "react"

import { SignupForm } from "@/components/auth-forms"
import { AuthShell } from "@/components/auth-shell"

export default function SignupPage() {
  return (
    <AuthShell
      eyebrow="Create account"
      title="Good things ahead."
      intro="Create your ShipSwift account to set up a business workspace or accept a team invitation."
    >
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading registration...</p>}>
        <SignupForm />
      </Suspense>
    </AuthShell>
  )
}
