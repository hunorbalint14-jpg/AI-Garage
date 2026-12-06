import { describe, it, expect, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { makeMfaValue, readMfaMarker } from "./mfa-cookie";

// The step-up marker names the user AND the Supabase session it was issued to
// (AI Scan alert 71), is signed, and lapses after 12 hours.

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-signing-secret";
});

const HOUR = 60 * 60 * 1000;

describe("MFA marker cookie", () => {
  it("round-trips the user and session", async () => {
    expect(await readMfaMarker(await makeMfaValue("u_1", "s_1", Date.now()))).toEqual({ userId: "u_1", sessionId: "s_1" });
    expect(await readMfaMarker(await makeMfaValue("u_2", "s_other", Date.now()))).toEqual({ userId: "u_2", sessionId: "s_other" });
  });

  it("rejects a tampered session id", async () => {
    const v = await makeMfaValue("u_1", "s_1", Date.now());
    expect(await readMfaMarker(v.replace("|s_1|", "|s_2|"))).toBeNull();
  });

  it("rejects a value signed with another key", async () => {
    const v = await makeMfaValue("u_1", "s_1", Date.now());
    process.env.SUPABASE_SERVICE_ROLE_KEY = "another-secret";
    expect(await readMfaMarker(v)).toBeNull();
  });

  it("lapses after 12 hours", async () => {
    expect(await readMfaMarker(await makeMfaValue("u_1", "s_1", Date.now() - 11 * HOUR))).not.toBeNull();
    expect(await readMfaMarker(await makeMfaValue("u_1", "s_1", Date.now() - 12 * HOUR - 60_000))).toBeNull();
  });

  it("ignores the old user-only format, even validly signed", async () => {
    const payload = `u_1|${Date.now()}`;
    const sig = createHmac("sha256", "test-signing-secret").update(payload).digest("hex");
    expect(await readMfaMarker(`${payload}.${sig}`)).toBeNull();
  });

  it("won't mint a marker without a session", async () => {
    await expect(makeMfaValue("u_1", "", Date.now())).rejects.toThrow();
    await expect(makeMfaValue("u_1", "s|x", Date.now())).rejects.toThrow();
  });

  it("reads nothing from nothing", async () => {
    expect(await readMfaMarker(undefined)).toBeNull();
    expect(await readMfaMarker("no-signature")).toBeNull();
  });
});
