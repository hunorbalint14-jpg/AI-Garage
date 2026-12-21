import { type NextRequest, NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { safeInternalPath } from "@/lib/safe-redirect";
import { settleUnverifiedPassword } from "@/lib/unverified-password";
import { HANDOFF_BIND_COOKIE, handoffBindingCookie, isBoundHandoff } from "@/lib/handoff-binding";
import { isSameOriginRequest } from "@/lib/same-origin";
import { signResetToken } from "@/lib/reset-token";
import { STAFF_LANDING_PATH, type HandoffOtpType } from "@/lib/staff-tenant-handoff";
import { getCurrentTenant, resolvePortalForUser } from "@/lib/tenant-data";
import { logAudit } from "@/lib/audit";

// Redeem a one-time email-link token on THIS subdomain. Called with
// ?token_hash=...&next=/staff[&type=signup]:
//   - cross-subdomain staff sign-in (the user authenticated on the root domain);
//   - email confirmation for new owners and customers, where verifying the
//     token also confirms the address (see lib/email-confirmation);
//   - password reset (type=recovery, see lib/password-reset), which always ends
//     on /reset-password with a signed token for the new-password form;
//   - "Email link" sign-in (intent=signin, see lib/sign-in-link), which is
//     audited as a login and sends staff to the staff portal. The other links
//     are audited where they are minted.
// verifyOtp sets the auth cookies here, then we redirect to `next`.
//
// &intent=confirm marks the confirmation email sent straight after
// registering: only that link keeps a password set before the address was
// confirmed. Any other link replaces it (AI Scan alerts #60, #65).
//
// Login CSRF (AI Scan alert #69): a GET redeems only when this browser holds
// the binding cookie set by the redirect that minted the link (same-browser
// sign-in). Any other link gets a page naming the account it signs in to, and
// is redeemed by that page's same-origin POST. See lib/handoff-binding.

// Only the token types we mint. "signup" is what Supabase may issue for an
// unconfirmed account; anything else falls back to magiclink.
const ALLOWED_TYPES = new Set<HandoffOtpType>(["magiclink", "signup", "recovery"]);
const RESET_PATH = "/reset-password";

type Params = { tokenHash: string | null; next: string; type: HandoffOtpType; confirm: boolean; signIn: boolean; loginPath: string };

function readParams(get: (k: string) => string | null): Params {
  const rawType = (get("type") ?? "magiclink") as HandoffOtpType;
  const type = ALLOWED_TYPES.has(rawType) ? rawType : "magiclink";
  const next = type === "recovery" ? RESET_PATH : safeInternalPath(get("next"), "/staff");
  return {
    tokenHash: get("token_hash"),
    next,
    type,
    confirm: get("intent") === "confirm",
    signIn: get("intent") === "signin",
    // Send a failure back to the sign-in page for the portal they were heading
    // to. A dead reset link goes to /reset-password, which offers a new one.
    loginPath: type === "recovery" ? RESET_PATH : next.startsWith("/staff") ? "/staff/login" : "/login",
  };
}

// Same-host redirect. The Location is relative so it always resolves against
// the host the browser used: request.url's origin isn't that host everywhere
// (it's localhost under next dev), and the confirm page's CSP
// (form-action 'self') refuses a POST that redirects to another origin.
function seeOther(path: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { location: path } });
}

async function auditFailedSignIn(reason: string) {
  const tenant = await getCurrentTenant();
  await logAudit({
    action: "auth.login_failed",
    actorUserId: null,
    actorEmail: null,
    organizationId: tenant?.organization.id ?? null,
    metadata: { method: "magiclink", reason },
  });
}

// Where a signed-in visitor goes: the new-password form for a reset, their own
// portal for an "Email link" sign-in, else the link's own destination.
async function destination(p: Params, user: User): Promise<string> {
  if (p.type === "recovery") return `${RESET_PATH}?t=${signResetToken(user.id)}`;
  if (!p.signIn) return p.next;
  const { portal, organizationId } = await resolvePortalForUser(user.id);
  await logAudit({
    action: "auth.login",
    actorUserId: user.id,
    actorEmail: user.email ?? null,
    organizationId,
    metadata: { method: "magiclink", portal },
  });
  return portal === "staff" ? STAFF_LANDING_PATH : p.next;
}

async function redeem(p: Params & { tokenHash: string }) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: p.tokenHash, type: p.type });

  if (error || !data.user) {
    const reason = error?.message ?? "no_user_after_verify";
    if (p.signIn) await auditFailedSignIn(reason);
    return seeOther(`${p.loginPath}?error=handoff-failed&reason=${encodeURIComponent(reason)}`);
  }

  if (!(await settleUnverifiedPassword(data.user, { keep: p.confirm }))) {
    await supabase.auth.signOut();
    return seeOther(`${p.loginPath}?error=handoff-failed`);
  }

  const res = seeOther(await destination(p, data.user));
  const bind = handoffBindingCookie(p.tokenHash);
  res.cookies.set(bind.name, "", { ...bind.options, maxAge: 0 });
  return res;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function confirmPage(p: Params & { tokenHash: string }, email: string | null): NextResponse {
  const field = (name: string, value: string) =>
    `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
  const who = email ? `<strong>${escapeHtml(email)}</strong>` : "the account this link was sent to";
  const reset = p.type === "recovery";
  const title = reset ? "Reset your password" : "Continue signing in";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f19;color:#e5e7eb;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
  main{max-width:380px;margin:24px;padding:32px;border:1px solid rgba(255,255,255,.1);border-radius:16px;background:rgba(255,255,255,.03)}
  h1{margin:0 0 8px;font-size:22px;color:#fff} p{margin:0 0 16px;font-size:14px;line-height:1.5;color:#9ca3af} strong{color:#fff;word-break:break-all}
  button{width:100%;padding:11px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-size:14px;font-weight:600;cursor:pointer}
  small{display:block;margin-top:14px;font-size:12px;color:#6b7280}
</style></head>
<body><main>
  <h1>${title}</h1>
  <p>This link ${reset ? "resets the password for" : "signs you in as"} ${who}.</p>
  <form method="post" action="/auth/handoff">
    ${field("token_hash", p.tokenHash)}${field("next", p.next)}${field("type", p.type)}${p.confirm ? field("intent", "confirm") : p.signIn ? field("intent", "signin") : ""}
    <button type="submit">Continue</button>
  </form>
  <small>Not your account? Close this page. Nothing happens unless you continue.</small>
</main></body></html>`;
  return new NextResponse(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // same-origin, NOT no-referrer: under no-referrer browsers send
      // "Origin: null" on the form's POST (Fetch spec, "append a request
      // Origin header"), so isSameOriginRequest refused every Continue with
      // 403 Forbidden. same-origin still keeps the token out of any Referer
      // sent to another site.
      "referrer-policy": "same-origin",
      "x-frame-options": "DENY",
      "content-security-policy": "frame-ancestors 'none'",
    },
  });
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const p = readParams((k) => searchParams.get(k));
  if (!p.tokenHash) return seeOther(`${p.loginPath}?error=missing-token`);
  const tokenHash = p.tokenHash;

  // Same browser that asked for this link: redeem straight away.
  if (isBoundHandoff(request.cookies.get(HANDOFF_BIND_COOKIE)?.value, tokenHash)) {
    return redeem({ ...p, tokenHash });
  }

  // Anyone else: say whose account this is, redeem only on their say-so. A
  // GET never spends the token, so link scanners that prefetch email links
  // can't use it up either.
  const admin = createAdminClient();
  const { data: email } = await admin.rpc("email_link_account", { p_token_hash: tokenHash });
  return confirmPage({ ...p, tokenHash }, typeof email === "string" ? email : null);
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const form = await request.formData();
  const p = readParams((k) => {
    const v = form.get(k);
    return typeof v === "string" ? v : null;
  });
  if (!p.tokenHash) return seeOther(`${p.loginPath}?error=missing-token`);
  return redeem({ ...p, tokenHash: p.tokenHash });
}
