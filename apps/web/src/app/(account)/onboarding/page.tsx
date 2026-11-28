import { OnboardingWizard } from "@/components/auth-forms"
import { AuthShell } from "@/components/auth-shell"

export default function OnboardingPage() {
  return (
    <AuthShell
      eyebrow="Company onboarding"
      title="Set your business in motion."
      intro="Provide your company details and shipping preferences to create your workspace."
    >
      <OnboardingWizard />
    </AuthShell>
  )
}
