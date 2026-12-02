import { describe, it, expect } from "vitest";
import { customerBelongsToUser, sameEmail } from "./customer-linking";

describe("sameEmail", () => {
  it("matches case- and whitespace-insensitively", () => {
    expect(sameEmail("Jo@Example.com", " jo@example.com ")).toBe(true);
  });

  it("never matches a different or missing address", () => {
    expect(sameEmail("jo@example.com", "victim@example.com")).toBe(false);
    expect(sameEmail(null, "jo@example.com")).toBe(false);
    expect(sameEmail("", "")).toBe(false);
    expect(sameEmail(undefined, undefined)).toBe(false);
  });
});

describe("customerBelongsToUser", () => {
  it("accepts an unlinked record or one linked to this user", () => {
    expect(customerBelongsToUser({ user_id: null }, "u_1")).toBe(true);
    expect(customerBelongsToUser({ user_id: "u_1" }, "u_1")).toBe(true);
  });

  it("rejects a record linked to a different account", () => {
    expect(customerBelongsToUser({ user_id: "u_2" }, "u_1")).toBe(false);
  });
});
