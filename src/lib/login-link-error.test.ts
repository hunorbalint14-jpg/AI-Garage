import { describe, it, expect } from "vitest";
import { loginLinkError } from "./login-link-error";

describe("loginLinkError", () => {
  it("explains a failed emailed link and what to do next", () => {
    expect(loginLinkError("auth-callback-failed", "Ask for a new one.")).toMatch(/expired.*Ask for a new one\.$/);
    expect(loginLinkError("handoff-failed", "x")).not.toBeNull();
  });

  it("shows nothing for no error, or text put in the URL by someone else", () => {
    expect(loginLinkError(undefined, "x")).toBeNull();
    expect(loginLinkError("Call this number", "x")).toBeNull();
    expect(loginLinkError(["handoff-failed", "y"], "x")).toBeNull();
  });
});
