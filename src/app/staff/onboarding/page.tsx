import { redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { emptyAnswers, type AiProfileAnswers } from "@/lib/ai-profile";
import { OnboardingForm } from "./onboarding-form";
import { CopilotChat } from "./copilot-chat";
import { setupCopilotRefusal } from "@/lib/setup-copilot-access";
import { loadOpenSession } from "@/lib/setup-copilot";

export const dynamic = "force-dynamic";

// Owner-only AI setup survey. Gates the dashboard on first login (staff/layout
// redirects a not-yet-onboarded owner here) and is also reachable from Settings
// to edit later. Non-owners never see it. With the setup_copilot flag on, the
// first visit is the setup chat instead; ?mode=forms keeps the survey.
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner") redirect("/staff");

  const admin = createAdminClient();
  const { mode } = await searchParams;

  if (mode !== "forms" && (await setupCopilotRefusal(ctx)) === null) {
    const session = await loadOpenSession(admin, ctx.organization.id);
    return (
      <CopilotChat
        orgName={ctx.organization.name}
        brandColor={ctx.branding.primaryColor ?? "#22c55e"}
        initialSessionId={session?.id ?? null}
        initialTranscript={session?.transcript ?? []}
        initialProposals={session?.proposals ?? []}
      />
    );
  }

  const { data } = await admin
    .from("organizations")
    .select("ai_profile, ai_brief, ai_onboarded_at")
    .eq("id", ctx.organization.id)
    .maybeSingle();

  const row = data as
    | { ai_profile: AiProfileAnswers | null; ai_brief: string | null; ai_onboarded_at: string | null }
    | null;
  const initial: AiProfileAnswers = { ...emptyAnswers(), ...(row?.ai_profile ?? {}) };

  return (
    <OnboardingForm
      orgName={ctx.organization.name}
      brandColor={ctx.branding.primaryColor ?? "#22c55e"}
      initial={initial}
      brief={row?.ai_brief ?? null}
      isEdit={!!row?.ai_onboarded_at}
    />
  );
}
