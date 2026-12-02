import { describe, it, expect } from "vitest";
import { httpUrlOrNull } from "./safe-url";

describe("httpUrlOrNull", () => {
  it("accepts absolute http and https links, trimmed", () => {
    expect(httpUrlOrNull("https://g.page/r/abc/review")).toBe("https://g.page/r/abc/review");
    expect(httpUrlOrNull("  http://example.com/privacy  ")).toBe("http://example.com/privacy");
  });

  it.each([
    "javascript:alert(document.cookie)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "mailto:someone@example.com",
  ])("rejects non-web scheme %s", (value) => {
    expect(httpUrlOrNull(value)).toBeNull();
  });

  it("rejects relative, protocol-relative and malformed values", () => {
    expect(httpUrlOrNull("/privacy")).toBeNull();
    expect(httpUrlOrNull("//evil.example")).toBeNull();
    expect(httpUrlOrNull("example.com")).toBeNull();
    expect(httpUrlOrNull("https://")).toBeNull();
  });

  it("returns null for empty input", () => {
    expect(httpUrlOrNull("")).toBeNull();
    expect(httpUrlOrNull(null)).toBeNull();
    expect(httpUrlOrNull(undefined)).toBeNull();
  });
});
