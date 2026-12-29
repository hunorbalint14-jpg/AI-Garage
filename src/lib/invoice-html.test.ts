import { expect, it } from "vitest";
import { buildInvoiceHtml } from "./invoice-html";

it("shows typed text as typed, on its own lines", () => {
  const html = buildInvoiceHtml({
    invoiceNumber: "INV-1", issuedAt: "2026-12-01", dueAt: "2026-12-15", garageName: "A & B", garagePhone: null, garageEmail: null,
    logoUrl: null, brandColor: "#dc2626", customerName: "<i>Jo</i>",
    items: [{ description: "Tyre <16in>", type: "part", quantity: 1, unit_price: 10 }],
    subtotal: 10, vatRate: 20, vatAmount: 2, total: 12, notes: "One\nTwo <b>", payUrl: null,
  });
  expect(html).toContain("Tyre &lt;16in&gt;");
  expect(html).toContain("&lt;i&gt;Jo&lt;/i&gt;");
  expect(html).toContain("One<br>Two &lt;b&gt;");
  expect(html).toContain("A &amp; B");
});
