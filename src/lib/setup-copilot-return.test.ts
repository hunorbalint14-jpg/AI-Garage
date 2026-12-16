import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { SETUP_RETURN_COOKIE, setupReturnCookie, setupReturnTarget, withSetupReturn } from "./setup-copilot-return";

const req = (url: string, slug?: string) => {
  const r = new NextRequest(url);
  if (slug !== undefined) r.cookies.set(SETUP_RETURN_COOKIE, slug);
  return r;
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "ai-garage.co.uk");
});

describe("setup chat return after a hand-off", () => {
  it("sends a Settings redirect back to the tenant's setup chat with the result code", () => {
    expect(
      setupReturnTarget(req("https://ai-garage.co.uk/api/xero/connect/callback", "oakfield"), "/staff/settings?accounting=no-tenants", "accounting"),
    ).toBe("https://oakfield.ai-garage.co.uk/staff/onboarding?handoff=accounting&result=no-tenants");
  });

  it("leaves the redirect alone without the cookie, for other targets, or for a bad slug", () => {
    expect(setupReturnTarget(req("https://ai-garage.co.uk/api/x"), "/staff/settings", "stripe")).toBeNull();
    expect(setupReturnTarget(req("https://oak.ai-garage.co.uk/api/x", "oak"), "https://connect.stripe.com/setup/x", "stripe")).toBeNull();
    expect(setupReturnTarget(req("https://oak.ai-garage.co.uk/api/x", "oak"), "/staff/settings/billing?upgrade=1", "accounting")).toBeNull();
    expect(setupReturnTarget(req("https://ai-garage.co.uk/api/x", "evil.com/x"), "/staff/settings", "stripe")).toBeNull();
  });

  it("drops a result that isn't a short code", () => {
    expect(
      setupReturnTarget(req("https://oak.ai-garage.co.uk/api/x", "oak"), "/staff/settings?accounting=error&reason=<script>", "accounting"),
    ).toBe("https://oak.ai-garage.co.uk/staff/onboarding?handoff=accounting&result=error");
    expect(setupReturnTarget(req("https://oak.ai-garage.co.uk/api/x", "oak"), "/staff/settings?stripe=<b>", "stripe")).toBe(
      "https://oak.ai-garage.co.uk/staff/onboarding?handoff=stripe",
    );
  });

  it("wraps a route: redirects to the chat and clears the cookie", async () => {
    const handler = withSetupReturn("stripe", async (r) => NextResponse.redirect(new URL("/staff/settings?stripe=return", r.url)));
    const res = await handler(req("https://oak.ai-garage.co.uk/api/stripe/connect/return", "oak"));
    expect(res.headers.get("location")).toBe("https://oak.ai-garage.co.uk/staff/onboarding?handoff=stripe&result=return");
    expect(res.headers.get("set-cookie")).toContain(`${SETUP_RETURN_COOKIE}=;`);

    const plain = await handler(req("https://oak.ai-garage.co.uk/api/stripe/connect/return"));
    expect(plain.headers.get("location")).toBe("https://oak.ai-garage.co.uk/staff/settings?stripe=return");
  });

  it("scopes the cookie to the root domain and /api", () => {
    const c = setupReturnCookie("oak", { NEXT_PUBLIC_ROOT_DOMAIN: "ai-garage.co.uk", NODE_ENV: "production" });
    expect(c).toMatchObject({ value: "oak", path: "/api", domain: "ai-garage.co.uk", httpOnly: true, secure: true, sameSite: "lax" });
  });
});
