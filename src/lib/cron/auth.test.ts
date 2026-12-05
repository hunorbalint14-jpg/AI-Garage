import { describe, it, expect } from "vitest";
import { isCronAuthorized } from "./auth";

// AI Scan alert #45: with CRON_SECRET unset the old inline check compared the
// header against the literal "Bearer undefined", so anyone sending that header
// could run every cron job.
describe("isCronAuthorized", () => {
  const env = { CRON_SECRET: "s3cret" };

  it("accepts the configured bearer secret", () => {
    expect(isCronAuthorized("Bearer s3cret", env)).toBe(true);
  });

  it("rejects a missing or wrong header", () => {
    expect(isCronAuthorized(null, env)).toBe(false);
    expect(isCronAuthorized("", env)).toBe(false);
    expect(isCronAuthorized("Bearer nope", env)).toBe(false);
    expect(isCronAuthorized("s3cret", env)).toBe(false);
  });

  it("fails closed when CRON_SECRET is unset or blank", () => {
    expect(isCronAuthorized("Bearer undefined", {})).toBe(false);
    expect(isCronAuthorized("Bearer ", { CRON_SECRET: "" })).toBe(false);
    expect(isCronAuthorized("Bearer ", { CRON_SECRET: "   " })).toBe(false);
  });

  it("ignores surrounding whitespace in the configured secret", () => {
    expect(isCronAuthorized("Bearer s3cret", { CRON_SECRET: " s3cret\n" })).toBe(true);
  });
});
