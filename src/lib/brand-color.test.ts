import { readdirSync, readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { brandTextOnWhite, DEFAULT_BRAND_COLOR, onBrandColor, safeBrandColor } from "./brand-color";
import { buildInvoiceHtml } from "./invoice-html";
import { buildInvoicePrintHtml } from "./invoice-print-html";
import { buildQuotePrintHtml } from "./quote-print-html";

const ATTACK = "red;}</style><script>alert(document.domain)</script><style>";

describe("safeBrandColor", () => {
  it("keeps a 6-digit hex colour", () => {
    expect(safeBrandColor("#12ab9F")).toBe("#12ab9F");
    expect(safeBrandColor(" #dc2626 ")).toBe("#dc2626");
  });

  it("falls back for anything else", () => {
    for (const v of [ATTACK, "red", "#fff", "#12345g", "url(x)", "", null, undefined]) {
      expect(safeBrandColor(v)).toBe(DEFAULT_BRAND_COLOR);
    }
    expect(safeBrandColor("nope", "#000000")).toBe("#000000");
  });
});

// AI Scan alert #33: primary_color went raw into the print templates' <style>
// block and a style attribute, so a stored value could close the style and run
// script (CSP allows inline scripts).
describe("print templates never emit a non-hex brand colour", () => {
  const org = { name: "Smith Motors", logo_url: null, primary_color: ATTACK };
  const customer = { full_name: "Jo Bloggs", email: "jo@example.com", phone: null };

  it("invoice", () => {
    const html = buildInvoicePrintHtml({
      invoice: {
        invoice_number: "INV-1", status: "sent", subtotal: 100, vat_rate: 20, vat_amount: 20, total: 120,
        issued_at: "2026-12-01", due_at: "2026-12-15", paid_at: null, notes: null, customer,
      },
      items: [{ description: "Oil change", type: "labour", quantity: 1, unit_price: 100 }],
      org,
      autoPrint: false,
    });
    expect(html).not.toContain("alert(document.domain)");
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain(DEFAULT_BRAND_COLOR);
  });

  it("quote", () => {
    const html = buildQuotePrintHtml({
      quote: {
        slug: "q1", status: "sent", title: "Brakes", customer_message: null, subtotal: 100, vat_rate: 20,
        vat_amount: 20, total: 120, created_at: "2026-12-01", sent_at: null, expires_at: null,
        revision_number: 1, revision_note: null, deposit_required: false, deposit_pct: null, deposit_amount: null,
        customer, vehicle: null,
      },
      items: [{ description: "Pads", type: "part", quantity: 1, unit_price: 100 }],
      org,
      autoPrint: false,
    });
    expect(html).not.toContain("alert(document.domain)");
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain(DEFAULT_BRAND_COLOR);
  });
});

describe("a garage's colour stays readable", () => {
  const NAVY = "#1e3a8a";
  const YELLOW = "#facc15";

  it("puts white on dark colours and near-black on pale ones", () => {
    expect(onBrandColor("#dc2626")).toBe("#ffffff");
    expect(onBrandColor(NAVY)).toBe("#ffffff");
    expect(onBrandColor(YELLOW)).toBe("#0e1014");
    expect(onBrandColor("#ffffff")).toBe("#0e1014");
  });

  it("uses the colour as text on white only when it is dark enough", () => {
    expect(brandTextOnWhite(NAVY)).toBe(NAVY);
    expect(brandTextOnWhite(YELLOW)).toBe("#0e1014");
  });

  it("keeps the amount to pay readable in the invoice email", () => {
    const email = (brandColor: string) =>
      buildInvoiceHtml({
        invoiceNumber: "INV-1", issuedAt: "2026-12-01", dueAt: "2026-12-15", garageName: "Smith Motors",
        garagePhone: null, garageEmail: null, logoUrl: null, brandColor, customerName: "Jo Bloggs", items: [],
        subtotal: 100, vatRate: 20, vatAmount: 20, total: 120, notes: null, payUrl: "https://pay.example",
      });
    const pale = email("#22c55e");
    expect(pale).toContain("background:#22c55e");
    expect(pale).not.toMatch(/[; ]color:#(22c55e|ffffff)/);
    expect(email(NAVY)).toMatch(new RegExp(`[; ]color:${NAVY}">£120.00`));
    // The garage's name sits on the coloured band, so it is never in a fixed dark colour.
    expect(email(NAVY).match(/color:(#\w+)[^>]*>Smith Motors</g)).toEqual([expect.stringContaining("color:#ffffff")]);
  });

  // The red demo garage hides both mistakes: white looks fine on it, and so does red text.
  it("is never used raw as text, or under fixed white text", () => {
    const brand = String.raw`(?:org\??\.primary_color|(?:org|primary|brand|btn)Color|primary|accent)\b`;
    const rawText = new RegExp(String.raw`[{ ]color(?:: ${brand}| \})`);
    const whiteOnBrand = new RegExp(
      String.raw`\btext-white\b(?!/)[^<]{0,250}?\bbackground(?:Color)?: ${brand}|background(?:Color)?: ${brand}[^}]*color: "#fff`,
    );
    const customerPages = readdirSync("src", { recursive: true, encoding: "utf8" })
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => /^(app|components)\/.*\.tsx$/.test(f) && !/^app\/(staff\/(?!login)|admin)|^components\/staff/.test(f));
    const bad = customerPages.filter((f) => {
      const src = readFileSync(`src/${f}`, "utf8");
      return rawText.test(src) || whiteOnBrand.test(src);
    });
    expect(customerPages.length).toBeGreaterThan(50);
    expect(bad, "Use onBrandColor or brandTextOnWhite from src/lib/brand-color.ts").toEqual([]);
  });
});
