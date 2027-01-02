"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendOrgWelcomeEmail } from "@/lib/signup-welcome";
import { mintEmailLinkToken } from "@/lib/email-confirmation";
import { handoffUrl, STAFF_LANDING_PATH } from "@/lib/staff-tenant-handoff";
import { validateSlug } from "@/lib/slug";
import { findSlugConflict } from "@/lib/slug-availability";
import { emailSchema, nameSchema, passwordSchema, parseOrError } from "@/lib/validation";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { emailAddressProblem, emailDomainProblem } from "@/lib/signup-email-check";
import { loadSuppressed } from "@/lib/email-suppression";
import { HEARD_FROM, type HeardFrom } from "@/lib/heard-from";
import { z } from "zod";

const signupSchema = z.object({
  businessName: nameSchema,
  ownerName: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  // Optional, so no answer (or one we don't know) never stops a sign-up.
  heardFrom: z.enum(Object.keys(HEARD_FROM) as HeardFrom[]).nullable().catch(null),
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
    heardFrom: formData.get("heardFrom"),
  });
  if ("error" in parsed) return parsed;
  const { businessName, ownerName, email, password, heardFrom } = parsed.data;

  // An address that can't receive the confirm link must fail here, before
  // anything is created: otherwise the org, branch and subdomain exist with an
  // owner who can never sign in.
  const addressProblem = emailAddressProblem(email);
  if (addressProblem) return { error: addressProblem };

  const slugInput = (formData.get("slug") as string | null)?.trim().toLowerCase();
  if (!slugInput) return { error: "Choose a web address." };

  const slugError = validateSlug(slugInput);
  if (slugError) return { error: slugError };

  const limited = await enforceRateLimit("signup");
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const domainProblem = await emailDomainProblem(email);
  if (domainProblem) return { error: domainProblem };

  const admin = createAdminClient();

  // A previous hard bounce or spam complaint means sendEmail will refuse this
  // address, so the welcome email (and its confirm link) could never arrive.
  if ((await loadSuppressed(admin, [email])).has(email)) {
    return {
      error:
        "We can't send email to that address because an earlier email to it bounced. Use a different email address.",
    };
  }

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
    .insert({ slug: slugInput, name: businessName, heard_from: heardFrom })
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

  // Send the welcome email (it carries the confirm-your-email link) BEFORE
  // telling the owner to check their inbox. If Resend won't take it, undo the
  // whole sign-up: an owner who never gets the link can't sign in, and the
  // half-made garage would hold the subdomain. Addresses Resend accepts but
  // that bounce later are
  // cleaned up by the bounce webhook (lib/signup-cleanup.ts).
  const confirmUrl = handoffUrl(slugInput, confirmToken.tokenHash, STAFF_LANDING_PATH, confirmToken.type, {
    confirm: true,
  });
  if (process.env.RESEND_API_KEY || process.env.NODE_ENV === "production") {
    const sent = await sendOrgWelcomeEmail({ ownerName, email, orgName: businessName, slug: slugInput, confirmUrl });
    if (!sent.ok) {
      await admin.from("org_users").delete().eq("organization_id", org.id);
      await admin.from("locations").delete().eq("id", location.id);
      await admin.from("organizations").delete().eq("id", org.id);
      await admin.auth.admin.deleteUser(userId);
      return {
        error: sent.suppressed
          ? "We can't send email to that address because an earlier email to it bounced. Use a different email address."
          : `We couldn't send the confirmation email to ${email}, so your garage wasn't created. Check the address and try again.`,
      };
    }
  } else {
    // Local dev without Resend: nothing can be sent, so don't block sign-up.
    console.warn("[signup] RESEND_API_KEY not set; welcome email skipped");
  }

  // Seed the org's default eVHC checklist (#497). Best-effort: a missing
  // template just means the inspections UI offers none until an admin adds
  // one — never block signup on it.
  const { error: seedErr } = await admin.rpc("seed_default_inspection_template", {
    p_organization_id: org.id,
  });
  if (seedErr) console.error("[signup] inspection template seed failed", seedErr.message);
  const { error: buyerSeedErr } = await admin.rpc("seed_pre_purchase_template", { p_organization_id: org.id });
  if (buyerSeedErr) console.error("[signup] pre-purchase template seed failed", buyerSeedErr.message);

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
