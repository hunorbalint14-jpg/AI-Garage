import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { safeInternalPath } from "@/lib/safe-redirect";
import { jsonForScript } from "@/lib/json-script";
import { signResetToken } from "@/lib/reset-token";
import { logAudit } from "@/lib/audit";
import { resolvePortalForUser, getCurrentTenant } from "@/lib/tenant-data";
import { settleUnverifiedPassword } from "@/lib/unverified-password";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeInternalPath(searchParams.get("next"), "/dashboard");

  const host = request.headers.get("host") ?? "localhost:3000";
  const protocol =
    host.includes("localhost") || host.includes("localtest.me") ? "http" : "https";
  const origin = `${protocol}://${host}`;

  if (!code) {
    // Magiclink + invite emails generated via the admin API redirect with
    // tokens in the URL fragment (#access_token=...&refresh_token=...) — the
    // legacy "implicit" flow. The hash never reaches the server, so we
    // return a tiny HTML bridge that reads it client-side, posts the tokens
    // to /api/auth/set-session (which writes the session cookies), and
    // then navigates to `next`.
    //
    // `next` comes from the URL and `fallback` from the Host header, so both
    // go through jsonForScript: plain JSON.stringify leaves "</script>" intact
    // and an attacker-crafted link could close this script and run their own
    // (AI Scan alert #10).
    const fallback = `${origin}/login?error=auth-callback-failed`;
    const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Signing you in…</title></head>
<body>
<p style="font-family:system-ui;padding:24px">Signing you in…</p>
<script>
(function () {
  var hash = (window.location.hash || "").replace(/^#/, "");
  if (!hash) { window.location.replace(${jsonForScript(fallback)}); return; }
  var p = new URLSearchParams(hash);
  var at = p.get("access_token");
  var rt = p.get("refresh_token");
  if (!at || !rt) { window.location.replace(${jsonForScript(fallback)}); return; }
  fetch("/api/auth/set-session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ access_token: at, refresh_token: rt }),
  }).then(function (r) {
    if (!r.ok) { window.location.replace(${jsonForScript(fallback)}); return; }
    window.location.replace(${jsonForScript(next)});
  }).catch(function () {
    window.location.replace(${jsonForScript(fallback)});
  });
})();
</script>
</body></html>`;
    return new NextResponse(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  // Collect cookies written during session exchange
  const pendingCookies: { name: string; value: string; options: Record<string, unknown> }[] = [];

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookies) {
          for (const c of cookies) pendingCookies.push(c);
        },
      },
    },
  );

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    const tenant = await getCurrentTenant();
    await logAudit({
      action: "auth.login_failed",
      actorUserId: null,
      actorEmail: null,
      organizationId: tenant?.organization.id ?? null,
      metadata: { method: "magiclink", reason: error.message },
    });
    return NextResponse.redirect(`${origin}/login?error=auth-callback-failed`);
  }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    const tenant = await getCurrentTenant();
    await logAudit({
      action: "auth.login_failed",
      actorUserId: null,
      actorEmail: null,
      organizationId: tenant?.organization.id ?? null,
      metadata: { method: "magiclink", reason: "no_user_after_exchange" },
    });
    return NextResponse.redirect(`${origin}/login?error=auth-callback-failed`);
  }

  // A magic-link, invite or recovery sign-in never keeps a password set before
  // the address was confirmed (AI Scan alert #65). If that fails, don't write
  // the session cookies.
  if (!(await settleUnverifiedPassword(user, { keep: false }))) {
    return NextResponse.redirect(`${origin}/login?error=auth-callback-failed`);
  }

  // Determine redirect URL
  let redirectTo = `${origin}${next}`;

  if (next === "/reset-password") {
    const token = signResetToken(user.id);
    redirectTo = `${origin}/reset-password?t=${token}`;
  } else {
    // Detect staff vs customer using the shared portal helper, then log the login.
    const { portal, organizationId } = await resolvePortalForUser(user.id);
    await logAudit({
      action: "auth.login",
      actorUserId: user.id,
      actorEmail: user.email ?? null,
      organizationId,
      metadata: { method: "magiclink", portal },
    });
    if (portal === "staff") {
      // Branch chooser forwards single-branch users straight to /staff.
      redirectTo = `${origin}/staff/select-branch`;
    }
  }

  // Build redirect response and apply session cookies
  const response = NextResponse.redirect(redirectTo);
  for (const { name, value, options } of pendingCookies) {
    response.cookies.set(name, value, options as Parameters<typeof response.cookies.set>[2]);
  }
  return response;
}
