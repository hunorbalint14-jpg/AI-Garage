"use server";

import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendOrgWelcomeEmail } from "@/lib/signup-welcome";
import { mintEmailLinkToken } from "@/lib/email-confirmation";
import { handoffUrl, STAFF_LANDING_PATH } from "@/lib/staff-tenant-handoff";
import { validateSlug } from "@/lib/slug";
import { findSlugConflict } from "@/lib/slug-availability";
import { emailSchema, nameSchema, passwordSchema, parseOrError } from "@/lib/validation";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { z } from "zod";

const signupSchema = z.object({
  businessName: nameSchema,
  ownerName: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

// The owner can't sign in until they confirm their email, so success means
// "check your inbox", with the staff sign-in URL for after they've confirmed.
export type SignupResult = { error: string } | { checkEmail: true; email: string; loginUrl: string };

export async function signUpGarage(formData: FormData): Promise<SignupResult> {
  const parsed = parseOrError(signupSchema, {
    businessName: formData.get("businessName"),
    ownerName: formData.get("ownerName"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if ("error" in parsed) return parsed;
  const { businessName, ownerName, email, password } = parsed.data;

  const slugInput = (formData.get("slug") as string | null)?.trim().toLowerCase();
  if (!slugInput) return { error: "Subdomain is required." };

  const slugError = validateSlug(slugInput);
  if (slugError) return { error: slugError };

  const limited = await enforceRateLimit("signup");
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const admin = createAdminClient();

  // Unique across orgs, locations, AND retired slugs. Reject early so we surface
  // a clean error before creating an auth user.
  const conflict = await findSlugConflict(admin, slugInput);
  if (conflict) return { error: conflict };

  // Created UNCONFIRMED: never pre-confirm an address nobody has proven they
  // own. Supabase refuses a password sign-in until the emailed link is clicked,
  // so an account made with someone else's email (a customer's, or one on
  // PLATFORM_ADMIN_EMAILS) is useless to whoever made it (AI Scan alert #1).
  const { data: userRes, error: userErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
    user_metadata: { full_name: ownerName },
  });
  if (userErr || !userRes?.user) {
    return { error: userErr?.message ?? "Failed to create user." };
  }
  const userId = userRes.user.id;

  // Mint the confirmation link up front, while the only thing to undo is the
  // user. Clicking it (via /auth/handoff) confirms the email and signs them in.
  const confirmToken = await mintEmailLinkToken(email);
  if (!confirmToken || confirmToken.userId !== userId) {
    await admin.auth.admin.deleteUser(userId);
    return { error: "Couldn't start email confirmation. Please try again." };
  }

  const { data: org, error: orgErr } = await admin
    .from("organizations")
    .insert({ slug: slugInput, name: businessName })
    .select("id")
    .single();
  if (orgErr || !org) {
    await admin.auth.admin.deleteUser(userId);
    return { error: orgErr?.message ?? "Failed to create organization." };
  }

  // First location uses the same slug as the org. Multi-location chains will
  // pick distinct slugs for additional branches via the (future) add-location flow.
  // `live_at` is deliberately unset — a new branch starts PRELIVE so the owner
  // can import and learn without messaging anyone (#585). Do not default it.
  const { data: location, error: locErr } = await admin
    .from("locations")
    .insert({
      organization_id: org.id,
      slug: slugInput,
      name: businessName,
    })
    .select("id")
    .single();
  if (locErr || !location) {
    await admin.from("organizations").delete().eq("id", org.id);
    await admin.auth.admin.deleteUser(userId);
    return { error: locErr?.message ?? "Failed to create location." };
  }

  const { error: linkErr } = await admin.from("org_users").insert({
    user_id: userId,
    organization_id: org.id,
    role: "owner",
  });
  if (linkErr) {
    await admin.from("locations").delete().eq("id", location.id);
    await admin.from("organizations").delete().eq("id", org.id);
    await admin.auth.admin.deleteUser(userId);
    return { error: linkErr.message };
  }

  // Seed the org's default eVHC checklist (#497). Best-effort: a missing
  // template just means the inspections UI offers none until an admin adds
  // one — never block signup on it.
  const { error: seedErr } = await admin.rpc("seed_default_inspection_template", {
    p_organization_id: org.id,
  });
  if (seedErr) console.error("[signup] inspection template seed failed", seedErr.message);

  // Welcome the new owner — every signup starts on free Starter, so this is the
  // platform's first contact + the canonical getting-started email, and it
  // carries the confirm-your-email button. Fire after the response so a slow
  // Resend call never delays the reply; best-effort, because a lost or expired
  // link is recovered at sign-in (signInStaff re-sends on email_not_confirmed).
  const confirmUrl = handoffUrl(slugInput, confirmToken.tokenHash, STAFF_LANDING_PATH, confirmToken.type, {
    confirm: true,
  });
  after(() => sendOrgWelcomeEmail({ ownerName, email, orgName: businessName, slug: slugInput, confirmUrl }));

  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localtest.me:3000";
  const hostname = rootDomain.split(":")[0];
  const isLocal =
    hostname === "localtest.me" ||
    hostname.endsWith(".local") ||
    hostname === "localhost";
  const protocol = isLocal ? "http" : "https";
  const loginUrl = `${protocol}://${slugInput}.${rootDomain}/staff/login?email=${encodeURIComponent(email)}`;

  return { checkEmail: true, email, loginUrl };
}
