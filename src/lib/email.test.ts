import { beforeEach, describe, it, expect, vi } from "vitest";

const send = vi.hoisted(() => vi.fn<(email: { from: string; html: string; text: string; replyTo?: string }) => Promise<unknown>>(async () => ({ data: { id: "m1" }, error: null })));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));
vi.mock("./email-suppression", () => ({ loadSuppressed: async () => new Set() }));
const org = { id: "o1", name: 'Smith "Motors" <x@evil.test>', primary_color: "#1e3a8a", logo_url: "https://cdn.test/logo.png", phone: "0117 123 4567" };
const branches = [{ id: "l1", reply_email: "desk@smith.test" }, { id: "l2", reply_email: null }];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => ({
        in: async (_c: string, ids: string[]) => ({
          data: (table === "locations" ? branches : [org]).filter((r) => ids.includes(r.id)),
          error: null,
        }),
      }),
    }),
  }),
}));

import { fromGarage, sendEmail, tenantBookingUrl } from "./email";

describe("sendEmail", () => {
  beforeEach(() => send.mockClear());
  const email = { to: "c@example.com", subject: "s", text: "Hi", cta: { url: "https://x.test", label: "Go" } };

  it("goes out in the garage's name, logo and colour, from our own address", async () => {
    await sendEmail({ ...email, organizationId: "o1" });
    const { from, html } = send.mock.calls[0][0];
    // The name can't add a second address.
    expect(from).toMatch(/^"Smith Motors x@evil\.test via AI Garage" <[^<>]+>$/);
    expect(from).toContain(fromGarage(undefined).match(/<.*>/)![0]);
    expect(html).toContain("https://cdn.test/logo.png");
    expect(html).toContain("background:#1e3a8a");
  });

  it("goes out as AI Garage without a garage, or when it can't be read", async () => {
    await sendEmail(email);
    await sendEmail({ ...email, organizationId: "gone" });
    for (const [sent] of send.mock.calls) {
      expect(sent.from).toBe(fromGarage(undefined));
      expect(sent.text).not.toContain("Nobody reads");
    }
  });

  it("sends customers' replies to the branch, or says that nobody reads them", async () => {
    const whole = "<p><!--reply-note--></p>";
    await sendEmail({ ...email, organizationId: "o1", locationId: "l1" });
    await sendEmail({ ...email, organizationId: "o1", locationId: "l2" });
    await sendEmail({ ...email, organizationId: "o1", locationId: "l2", html: whole });
    const [set, unset, document] = send.mock.calls.map(([sent]) => sent);
    expect(set.replyTo).toBe("desk@smith.test");
    expect(set.text + set.html).not.toContain("Nobody reads");
    expect(unset.replyTo).toBeUndefined();
    expect(unset.text).toMatch(/Nobody reads replies to this email\. Please call .* on 0117 123 4567\.$/);
    for (const { html } of [unset, document]) {
      expect(html).toContain("Nobody reads replies to this email.");
      expect(html).not.toContain("<x@evil.test>");
    }
  });
});

describe("tenantBookingUrl", () => {
  it("builds tenant subdomain URL", () => {
    // PUBLIC_ORIGIN is set at module load. With test env NEXT_PUBLIC_ROOT_DOMAIN=ai-garage.test
    // the helper falls back to ai-garage.co.uk because the test env doesn't include localtest.
    const url = tenantBookingUrl("acme");
    expect(url).toMatch(/^https:\/\/acme\./);
    expect(url).toMatch(/\/book$/);
  });

  it("supports custom path", () => {
    const url = tenantBookingUrl("acme", "/dashboard");
    expect(url).toMatch(/\/dashboard$/);
  });
});
