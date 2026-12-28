import { redirect } from "next/navigation";
import { requireStaffContext, type StaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { CopilotChat } from "./copilot-chat";
import { setupCopilotRefusal } from "@/lib/setup-copilot-access";
import { contextForBranch } from "@/lib/setup-copilot-shared";
import { loadOpenSession, settleReturnedHandoffs } from "@/lib/setup-copilot";

export const metadata = { title: "Set up your garage" };

export const dynamic = "force-dynamic";

// Owner-only setup copilot. Gates the dashboard on first login (staff/layout
// redirects a not-yet-onboarded owner here), when it opens on the chat, and is
// reachable from Settings, when it opens on "Your answers": the AI questions as
// one form. With the setup_copilot flag off, only the answers show.
// ?branch=<location id> is the shorter chat for a branch added after setup.
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ handoff?: string; result?: string; branch?: string }>;
}) {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner") redirect("/staff");

  const admin = createAdminClient();
  const { handoff, result, branch } = await searchParams;

  if (branch) return <BranchSetup ctx={ctx} branchId={branch} />;

  const { data } = await admin.from("organizations").select("ai_onboarded_at").eq("id", ctx.organization.id).maybeSingle();
  const common = {
    orgName: ctx.organization.name,
    brandColor: ctx.branding.primaryColor ?? "#22c55e",
    onboarded: !!(data as { ai_onboarded_at: string | null } | null)?.ai_onboarded_at,
  };

  if ((await setupCopilotRefusal(ctx)) !== null) {
    return <CopilotChat {...common} chatAvailable={false} initialSessionId={null} initialTranscript={[]} initialProposals={[]} />;
  }

  let session = await loadOpenSession(admin, ctx.organization.id);
  // Back from Stripe, an accounting sign-in or the import? Check what really
  // changed (the URL only says which flow it was) and let the chat pick up.
  let resume = false;
  if (session) {
    const settled = await settleReturnedHandoffs(admin, session, typeof result === "string" && /^[a-z-]{1,30}$/.test(result) ? result : null);
    session = settled.session;
    resume = settled.resume;
  }
  return (
    <CopilotChat
      {...common}
      initialSessionId={session?.id ?? null}
      initialTranscript={session?.transcript ?? []}
      initialProposals={session?.proposals ?? []}
      resumeOnLoad={resume}
      openChat={!common.onboarded || resume || !!handoff}
    />
  );
}

async function BranchSetup({ ctx, branchId }: { ctx: StaffContext; branchId: string }) {
  const branchCtx = contextForBranch(ctx, branchId);
  if (!branchCtx || (await setupCopilotRefusal(ctx)) !== null) redirect("/staff/settings?tab=locations");

  const admin = createAdminClient();
  // The garage itself comes first: an owner still in first-login setup goes there.
  const { data } = await admin.from("organizations").select("ai_onboarded_at").eq("id", ctx.organization.id).maybeSingle();
  if (!(data as { ai_onboarded_at: string | null } | null)?.ai_onboarded_at) redirect("/staff/onboarding");

  const session = await loadOpenSession(admin, ctx.organization.id, branchCtx.location.id);
  return (
    <CopilotChat
      key={branchCtx.location.id}
      orgName={ctx.organization.name}
      brandColor={ctx.branding.primaryColor ?? "#22c55e"}
      initialSessionId={session?.id ?? null}
      initialTranscript={session?.transcript ?? []}
      initialProposals={session?.proposals ?? []}
      branch={{ id: branchCtx.location.id, name: branchCtx.location.name }}
    />
  );
}
