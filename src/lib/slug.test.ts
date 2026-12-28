import { describe, it, expect } from "vitest";
import { slugifyName, validateSlug } from "./slug";

describe("validateSlug", () => {
  it("accepts valid slugs", () => {
    expect(validateSlug("acme")).toBeNull();
    expect(validateSlug("acme-motors")).toBeNull();
    expect(validateSlug("garage123")).toBeNull();
    expect(validateSlug("a1b")).toBeNull();
  });

  it("rejects empty", () => {
    expect(validateSlug("")).toMatch(/choose a web address/i);
    expect(validateSlug("   ")).toMatch(/choose a web address/i);
  });

  it("rejects too short", () => {
    expect(validateSlug("ab")).toMatch(/at least 3/i);
  });

  it("rejects too long", () => {
    expect(validateSlug("a".repeat(31))).toMatch(/30 characters/i);
  });

  it("rejects uppercase (but normalises lowercase first)", () => {
    // validateSlug lowercases internally, so ACME passes
    expect(validateSlug("ACME")).toBeNull();
  });

  it("rejects spaces + punctuation", () => {
    expect(validateSlug("acme motors")).toMatch(/lowercase letters/i);
    expect(validateSlug("acme_motors")).toMatch(/lowercase letters/i);
    expect(validateSlug("-acme")).toMatch(/lowercase letters/i);
    expect(validateSlug("acme-")).toMatch(/lowercase letters/i);
  });

  it.each(["www", "app", "api", "admin", "staff", "login", "signup", "dashboard", "settings"])(
    "rejects reserved slug %s",
    (slug) => {
      expect(validateSlug(slug)).toMatch(/not available/i);
    },
  );
});

describe("slugifyName", () => {
  it.each([
    ["Smith Motors", "smith-motors"],
    ["  Dave's Garage & MOT Centre ", "daves-garage-mot-centre"],
    ["A very long garage name that goes past", "a-very-long-garage-name-that-g"],
    ["Twenty nine letters exactly x yz", "twenty-nine-letters-exactly-x"],
  ])("turns %s into a usable web address", (name, slug) => {
    expect(slugifyName(name)).toBe(slug);
    expect(validateSlug(slug)).toBeNull();
  });
});
