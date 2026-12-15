import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { emailAddressProblem, emailDomainProblem } = await import("./signup-email-check");

describe("emailAddressProblem", () => {
  it.each(["owner@garage.co.uk", "hunor+copilot@gmail.com", "first.last@googlemail.com", "a.b+c.d@example.com"])(
    "accepts %s",
    (email) => expect(emailAddressProblem(email)).toBeNull(),
  );

  // The real bounce: a plus-tag typed before the name.
  it("rejects a local part that starts with +", () => {
    expect(emailAddressProblem("+hunor@gmail.com")).toMatch(/can't start with “\+”/);
    expect(emailAddressProblem("+tag@garage.co.uk")).toMatch(/can't start with/);
  });

  it.each([".owner@garage.co.uk", "owner.@garage.co.uk", "own..er@garage.co.uk"])("rejects a misplaced dot in %s", (email) =>
    expect(emailAddressProblem(email)).toMatch(/misplaced dot/),
  );

  it.each(["o_wner@gmail.com", "-owner@gmail.com", "own-er+x@googlemail.com"])("rejects %s as not a Gmail address", (email) =>
    expect(emailAddressProblem(email)).toMatch(/valid Gmail address/),
  );
});

function dnsError(code: string) {
  return Object.assign(new Error(code), { code });
}

describe("emailDomainProblem", () => {
  it("passes a domain with MX records", async () => {
    const resolver = { resolveMx: vi.fn(async () => [{ exchange: "mx", priority: 1 }]), resolve4: vi.fn() };
    expect(await emailDomainProblem("a@garage.co.uk", resolver)).toBeNull();
    expect(resolver.resolve4).not.toHaveBeenCalled();
  });

  it("rejects a domain that doesn't exist", async () => {
    const resolver = { resolveMx: vi.fn(async () => Promise.reject(dnsError("ENOTFOUND"))), resolve4: vi.fn() };
    expect(await emailDomainProblem("a@gmial.con", resolver)).toMatch(/can't find a mail server for “gmial.con”/);
  });

  it("falls back to the A record when there is no MX", async () => {
    const resolver = {
      resolveMx: vi.fn(async () => Promise.reject(dnsError("ENODATA"))),
      resolve4: vi.fn(async () => ["1.2.3.4"]),
    };
    expect(await emailDomainProblem("a@garage.co.uk", resolver)).toBeNull();
  });

  it("rejects a domain with neither MX nor A records", async () => {
    const resolver = {
      resolveMx: vi.fn(async () => Promise.reject(dnsError("ENODATA"))),
      resolve4: vi.fn(async () => Promise.reject(dnsError("ENODATA"))),
    };
    expect(await emailDomainProblem("a@garage.co.uk", resolver)).toMatch(/mail server/);
  });

  // DNS trouble on our side must never block a real sign-up.
  it("fails open on a DNS server error or a timeout", async () => {
    const failing = { resolveMx: vi.fn(async () => Promise.reject(dnsError("ESERVFAIL"))), resolve4: vi.fn() };
    expect(await emailDomainProblem("a@garage.co.uk", failing)).toBeNull();

    const slow = { resolveMx: vi.fn(() => new Promise<unknown[]>(() => {})), resolve4: vi.fn() };
    expect(await emailDomainProblem("a@garage.co.uk", slow, 10)).toBeNull();
  });

  it("skips development domains", async () => {
    const resolver = { resolveMx: vi.fn(), resolve4: vi.fn() };
    expect(await emailDomainProblem("owner@smith.example", resolver)).toBeNull();
    expect(await emailDomainProblem("owner@x.localtest.me", resolver)).toBeNull();
    expect(resolver.resolveMx).not.toHaveBeenCalled();
  });
});
