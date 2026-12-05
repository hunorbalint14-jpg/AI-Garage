import { describe, it, expect } from "vitest";
import { DEFAULT_BRAND_COLOR, safeBrandColor } from "./brand-color";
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
