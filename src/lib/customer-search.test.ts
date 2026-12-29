import { describe, it, expect } from "vitest";
import { customerFilters, registrationPattern, searchWords } from "./customer-search";

describe("searchWords", () => {
  it("drops what would break the filter", () => {
    expect(searchWords(' Smith,  (John) "J%" ')).toEqual(["Smith", "John", "J"]);
    expect(searchWords("(,)")).toEqual([]);
  });
});

describe("customerFilters", () => {
  it("makes one filter per word", () => {
    expect(customerFilters(["Smith", "John"])).toEqual([
      "full_name.ilike.%Smith%,phone.ilike.%Smith%,email.ilike.%Smith%",
      "full_name.ilike.%John%,phone.ilike.%John%,email.ilike.%John%",
    ]);
  });
  it("matches a number typed another way", () => {
    expect(customerFilters(["07700900456"])[0]).toContain("phone_e164.ilike.%7700900456%");
    expect(customerFilters(["+447700900456"])[0]).toContain("phone_e164.ilike.%7700900456%");
  });
});

describe("registrationPattern", () => {
  it("finds a registration however it is spaced", () => {
    expect(registrationPattern(["AB19CDE"])).toBe("%A%B%1%9%C%D%E%");
    expect(registrationPattern(["AB19", "CDE"])).toBe("%A%B%1%9%C%D%E%");
  });

  it("leaves other searches as words", () => {
    expect(registrationPattern(["Smith", "John"])).toBe("%Smith%John%");
    expect(registrationPattern(["brakes"])).toBe("%brakes%");
  });
});
