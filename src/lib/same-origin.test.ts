import { describe, it, expect } from "vitest";
import { isSameOriginRequest } from "./same-origin";

const req = (headers: Record<string, string>) => new Request("https://acme.example/x", { method: "POST", headers });

describe("isSameOriginRequest", () => {
  it("accepts a POST from a page on the same host", () => {
    expect(isSameOriginRequest(req({ origin: "https://acme.example", "x-forwarded-host": "acme.example" }))).toBe(true);
    expect(isSameOriginRequest(req({ origin: "http://acme.localtest.me:3000", host: "acme.localtest.me:3000" }))).toBe(true);
  });

  it("refuses another site, a sibling subdomain, or a different port", () => {
    expect(isSameOriginRequest(req({ origin: "https://evil.example", "x-forwarded-host": "acme.example" }))).toBe(false);
    expect(isSameOriginRequest(req({ origin: "https://rival.ai-garage.test", "x-forwarded-host": "acme.ai-garage.test" }))).toBe(false);
    expect(isSameOriginRequest(req({ origin: "https://acme.example:8443", "x-forwarded-host": "acme.example" }))).toBe(false);
  });

  it("refuses when Origin is missing, opaque or malformed", () => {
    expect(isSameOriginRequest(req({ "x-forwarded-host": "acme.example" }))).toBe(false);
    expect(isSameOriginRequest(req({ origin: "null", "x-forwarded-host": "acme.example" }))).toBe(false);
    expect(isSameOriginRequest(req({ origin: "not a url", "x-forwarded-host": "acme.example" }))).toBe(false);
  });

  it("refuses when the host is unknown", () => {
    expect(isSameOriginRequest(req({ origin: "https://acme.example" }))).toBe(false);
  });
});
