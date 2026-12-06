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
    //
    // Login CSRF (AI Scan alert #69): anyone can build this URL with tokens
    // for their OWN account and send it to someone else. So the page names
    // the account (the email claim in the access token) and signs in only
    // when the visitor chooses to continue.
    const fallback = `${origin}/login?error=auth-callback-failed`;
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Continue signing in</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f19;color:#e5e7eb;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
  main{max-width:380px;margin:24px;padding:32px;border:1px solid rgba(255,255,255,.1);border-radius:16px;background:rgba(255,255,255,.03)}
  h1{margin:0 0 8px;font-size:22px;color:#fff} p{margin:0 0 16px;font-size:14px;line-height:1.5;color:#9ca3af} strong{color:#fff;word-break:break-all}
  button{width:100%;padding:11px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-size:14px;font-weight:600;cursor:pointer}
  small{display:block;margin-top:14px;font-size:12px;color:#6b7280}
</style></head>
<body>
<main id="ask" hidden>
  <h1>Continue signing in</h1>
  <p>This link signs you in as <strong id="who">the account it was sent to</strong>.</p>
  <button id="go" type="button">Continue</button>
  <small>Not your account? Close this page. Nothing happens unless you continue.</small>
</main>
<p id="busy" hidden>Signing you in…</p>
<script>
(function () {
  var hash = (window.location.hash || "").replace(/^#/, "");
  if (!hash) { window.location.replace(${jsonForScript(fallback)}); return; }
  var p = new URLSearchParams(hash);
  var at = p.get("access_token");
  var rt = p.get("refresh_token");
  if (!at || !rt) { window.location.replace(${jsonForScript(fallback)}); return; }
  // Keep the tokens out of the address bar and history.
  history.replaceState(null, "", window.location.pathname + window.location.search);
  try {
    var b64 = at.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    var claims = JSON.parse(decodeURIComponent(escape(atob(b64))));
    if (claims && typeof claims.email === "string" && claims.email) {
      document.getElementById("who").textContent = claims.email;
    }
  } catch (e) {}
  document.getElementById("ask").hidden = false;
  document.getElementById("go").addEventListener("click", function () {
    document.getElementById("ask").hidden = true;
    document.getElementById("busy").hidden = false;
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
  });
})();
</script>
</body></html>`;
    return new NextResponse(html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors 'none'",
      },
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
