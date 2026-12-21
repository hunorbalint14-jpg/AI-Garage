import { createAdminClient } from "@/lib/supabase/admin";

// Cross-subdomain sign-in for staff who authenticated on the root marketing
// domain: mint a one-time magic-link token for THEIR account and send them to
// /auth/handoff on their tenant subdomain, which redeems it into a session.
//
// Deliberately NOT a "use server" module. createStaffTenantHandoff hands back a
// usable login token, so it must only ever run after the caller has
// authenticated the user (password via signInStaff, or a verified passkey).
// Exported from a "use server" file it becomes a server action anyone can POST
// to, which is how it used to be reachable (AI Scan alert #2).

const ROOT =
  process.env.ROOT_DOMAIN ??
  process.env.NEXT_PUBLIC_ROOT_DOMAIN ??
  "localtest.me:3000";
const ROOT_HOST = ROOT.split(":")[0];
const PORT = ROOT.includes(":") ? `:${ROOT.split(":")[1]}` : "";
const PROTOCOL =
  ROOT_HOST === "localhost" ||
  ROOT_HOST.endsWith("localtest.me") ||
  ROOT_HOST.endsWith(".local")
    ? "http"
    : "https";

export const STAFF_LANDING_PATH = "/staff/select-branch";

function tenantOrigin(slug: string) {
  return `${PROTOCOL}://${slug}.${ROOT_HOST}${PORT}`;
}

// OTP types /auth/handoff will redeem. "signup" is for email-confirmation links
// where Supabase issued a confirmation token instead of a magic link; "recovery"
// is for password-reset links (lib/password-reset).
export type HandoffOtpType = "magiclink" | "signup" | "recovery";

// opts.confirm marks the confirmation email sent straight after registering:
// only that link keeps a password chosen before the email was confirmed (see
// lib/unverified-password). Every other handoff link discards one.
// opts.signIn marks an "Email link" sign-in (lib/sign-in-link), which
// /auth/handoff records as a login and sends to the account's own portal.
export function handoffUrl(
  slug: string,
  tokenHash: string,
  next: string,
  type: HandoffOtpType = "magiclink",
  opts: { confirm?: boolean; signIn?: boolean } = {},
): string {
  const typeParam = type === "magiclink" ? "" : `&type=${type}`;
  const intentParam = opts.confirm ? "&intent=confirm" : opts.signIn ? "&intent=signin" : "";
  return `${tenantOrigin(slug)}/auth/handoff?token_hash=${encodeURIComponent(tokenHash)}&next=${encodeURIComponent(next)}${typeParam}${intentParam}`;
}

// The same link on any of our hosts: a subdomain (garage or "admin"), or the
// root domain when null. Built from our configured domain, never from the
// request's Host header, which the sender of the request controls.
export function rootHandoffUrl(
  subdomain: string | null,
  tokenHash: string,
  next: string,
  type: HandoffOtpType,
  opts: { signIn?: boolean } = {},
): string {
  if (subdomain) return handoffUrl(subdomain, tokenHash, next, type, opts);
  const url = new URL(handoffUrl("root", tokenHash, next, type, opts));
  return `${PROTOCOL}://${ROOT_HOST}${PORT}${url.pathname}${url.search}`;
}

export async function findTenantSlugForUser(userId: string): Promise<string | null> {
  const admin = createAdminClient();

  // Org-level membership (owners / admins) — find first location in their org
  const { data: orgMembership } = await admin
    .from("org_users")
    .select("organization_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (orgMembership) {
    const { data: location } = await admin
      .from("locations")
      .select("slug")
      .eq("organization_id", orgMembership.organization_id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (location) return location.slug;
  }

  // Location-level staff membership
  const { data: locMembership } = (await admin
    .from("location_users")
    .select("location:locations(slug)")
    .eq("user_id", userId)
    .maybeSingle()) as {
    data: { location: { slug: string } | null } | null;
  };
  if (locMembership?.location) return locMembership.location.slug;

  return null;
}

// Mint the handoff for an ALREADY-AUTHENTICATED user. Takes only the user id:
// the email the token is minted for comes from that user's own auth record, so
// a caller can never point the token at a different account.
//
// The caller redirects THIS browser to the URL, so it must also set
// handoffBindingCookie(tokenHash) on its response: /auth/handoff redeems
// straight away only for the browser holding it (AI Scan alert #69). Never
// return tokenHash to the client.
export async function createStaffTenantHandoff(
  userId: string,
  next: string = STAFF_LANDING_PATH,
): Promise<{ url: string; tokenHash: string } | { error: string }> {
  const admin = createAdminClient();

  const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(userId);
  const email = userRes?.user?.email;
  if (userErr || !email) return { error: "Account not found." };

  const slug = await findTenantSlugForUser(userId);
  if (!slug) {
    return { error: "No garage membership found for this account. Contact your administrator." };
  }

  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash) {
    return { error: error?.message ?? "Failed to generate handoff token." };
  }
  return { url: handoffUrl(slug, tokenHash, next), tokenHash };
}
