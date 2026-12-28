"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext, invalidateStaffLocationCacheForOrg } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { generateAiBrief, coerceAiProfileAnswers, emptyAnswers, type AiProfileAnswers } from "@/lib/ai-profile";
import { loadOpenSession, readAiProfile, saveSession } from "@/lib/setup-copilot";
import { setupCopilotRefusal } from "@/lib/setup-copilot-access";

export type AiAnswersResult = { error: string } | { answers: AiProfileAnswers; brief: string | null };

export async function loadAiAnswers(): Promise<AiAnswersResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner") return { error: "Only the owner can see the AI setup." };
  const { profile, brief } = await readAiProfile(createAdminClient(), ctx.organization.id);
  return { answers: { ...emptyAnswers(), ...(profile ?? {}) }, brief };
}

// Owner-only. Merges the answers that changed into the saved ones and rewrites
// the AI brief. Without the copilot chat these questions are the whole first
// setup, so saving them lifts the dashboard gate (ai_onboarded_at); with it, the
// chat's own finish or skip does.
export async function saveOnboarding(changes: unknown): Promise<AiAnswersResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner") return { error: "Only the owner can complete AI setup." };

  const admin = createAdminClient();
  const current = await readAiProfile(admin, ctx.organization.id);
  const answers = coerceAiProfileAnswers({ ...emptyAnswers(), ...(current.profile ?? {}), ...(changes as object) });

  // Generate the brief; never block setup on an AI hiccup — store answers
  // regardless and keep any previous brief if generation fails.
  let brief: string | null = null;
  try {
    brief = await generateAiBrief(ctx.organization.name, answers, {
      organizationId: ctx.organization.id,
      locationId: ctx.location.id,
      userId: ctx.user.id,
      feature: "ai_profile_brief",
    });
  } catch (e) {
    console.error("[onboarding] brief generation failed", e);
  }

  const update: Record<string, unknown> = {
    ai_profile: answers as unknown as Record<string, unknown>,
  };
  const chatAvailable = (await setupCopilotRefusal(ctx)) === null;
  if (!chatAvailable) update.ai_onboarded_at = new Date().toISOString();
  if (brief) update.ai_brief = brief;

  const { error } = await admin.from("organizations").update(update).eq("id", ctx.organization.id);
  if (error) return { error: error.message };

  await invalidateStaffLocationCacheForOrg(ctx.organization.id);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "settings.ai_profile_update",
    entityType: "organization",
    entityId: ctx.organization.id,
    metadata: { brief_generated: !!brief },
  });

  // A chat that's under way reads this before its next question.
  if (chatAvailable) {
    const session = await loadOpenSession(admin, ctx.organization.id);
    if (session && session.messages.length > 0) {
      await saveSession(admin, session, {
        pending_notes: [
          ...session.pending_notes,
          "filled in the AI profile questions on the form instead. Call get_setup_state and don't ask the ones answered there.",
        ],
      });
    }
  }

  revalidatePath("/staff");
  revalidatePath("/staff/settings");
  return { answers, brief: brief ?? current.brief };
}
