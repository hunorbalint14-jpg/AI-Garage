import { describe, it, expect } from "vitest";
import { jsonForScript } from "./json-script";

const breakout = '</script><script>alert(document.domain)</script>';
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

describe("jsonForScript", () => {
  it("leaves no markup the HTML parser could end a script on", () => {
    const out = jsonForScript({ name: breakout, next: `/x${breakout}` });
    expect(out).not.toMatch(/<\/?script/i);
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
  });

  it("decodes back to exactly the same value (JSON and JS read the escapes)", () => {
    const value = { name: `A & B <Motors> ${breakout}`, n: 3, list: ["x", null], sep: `a${LS}b${PS}c` };
    expect(JSON.parse(jsonForScript(value))).toEqual(value);
    // Evaluated as a JS literal too, as the inline callback script does.
    expect(new Function(`return ${jsonForScript(value)};`)()).toEqual(value);
  });

  it("escapes &, and the U+2028/U+2029 line separators", () => {
    expect(jsonForScript("&")).toBe('"\\u0026"');
    expect(jsonForScript(`${LS}${PS}`)).toBe('"\\u2028\\u2029"');
    expect(jsonForScript(`${LS}${PS}`)).not.toMatch(new RegExp(`[${LS}${PS}]`));
  });

  it("serializes plain values like JSON.stringify", () => {
    expect(jsonForScript("/dashboard")).toBe('"/dashboard"');
    expect(jsonForScript(42)).toBe("42");
    expect(jsonForScript(undefined)).toBe("null");
  });
});
