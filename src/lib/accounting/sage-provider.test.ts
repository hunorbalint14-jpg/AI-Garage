import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SAGE_ADDRESS_PLACEHOLDER,
  startRestrictedFields,
  sageProvider,
  sageReference,
} from "./sage-provider";
import type { AccountingConnection } from "./types";

describe("sageReference", () => {
  const uuid = "6a7b8c9d-1111-2222-3333-abcdefabcdef";

  it("is deterministic and stays under Sage's ~25-char reference cap", () => {
    const a = sageReference("AIG-", uuid);
    expect(a).toBe(sageReference("AIG-", uuid));
    expect(a).toBe("AIG-abcdefabcdef"); // prefix + last 12 hex of the uuid
    expect(a.length).toBeLessThanOrEqual(25);
    expect(sageReference("AIGCN-", uuid).length).toBeLessThanOrEqual(25);
  });

  it("differs across uuids and prefixes", () => {
    expect(sageReference("AIG-", uuid)).not.toBe(
      sageReference("AIG-", "6a7b8c9d-1111-2222-3333-abcdefabcd00"),
    );
    expect(sageReference("AIG-", uuid)).not.toBe(sageReference("AIGCN-", uuid));
  });
});

describe("startRestrictedFields", () => {
  it("reads the fields from Sage Start's 422", () => {
    expect(
      startRestrictedFields(
        new Error(
          "Sage POST /sales_invoices 422: The request contained parameters that are restricted for Start in United Kingdom [due_date] [InvalidRequest]",
        ),
      ),
    ).toEqual(["due_date"]);
    expect(
      startRestrictedFields(
        new Error(
          "Sage POST /sales_credit_notes 422: The request contained parameters that are restricted for Start in United Kingdom [credit_note_lines:quantity, notes] [InvalidRequest]",
        ),
      ),
    ).toEqual(["credit_note_lines:quantity", "notes"]);
  });

  it("is empty for other errors and statuses", () => {
    expect(
      startRestrictedFields(new Error("Sage POST /sales_invoices 500: restricted for Start [due_date]")),
    ).toEqual([]);
    expect(startRestrictedFields(new Error("Sage POST /sales_invoices 422: Invalid contact"))).toEqual([]);
    expect(startRestrictedFields("nope")).toEqual([]);
  });
});

describe("sageProvider on Sage Accounting Start", () => {
  const conn = {
    provider: "sage",
    externalId: "biz-1",
    accessToken: "at",
  } as unknown as AccountingConnection;

  type Call = {
    url: string;
    method: string;
    body: Record<string, Record<string, unknown>> | null;
  };

  function mockSage(
    postHandler: (path: string, body: Call["body"]) => Response,
  ) {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const method = init.method ?? "GET";
        const body = init.body ? JSON.parse(init.body as string) : null;
        calls.push({ url, method, body });
        if (method === "GET" && url.includes("/tax_rates")) {
          return Response.json({
            $items: [
              { id: "GB_STANDARD", percentage: 20 },
              { id: "GB_ZERO", percentage: 0 },
              { id: "GB_EXEMPT", percentage: 0 },
              { id: "GB_NO_TAX", percentage: 0 },
            ],
          });
        }
        if (method === "GET" && url.includes("/ledger_accounts")) {
          return Response.json({
            $items: [{ id: "led-sales", displayed_as: "Sales Type A (4000)" }],
          });
        }
        return postHandler(new URL(url).pathname, body);
      }),
    );
    return calls;
  }

  afterEach(() => vi.unstubAllGlobals());

  const line = {
    description: "Service",
    quantity: 1,
    unitAmount: 100,
    taxTreatment: "standard" as const,
  };

  it("retries an invoice without due_date when Start refuses it", async () => {
    const calls = mockSage((_path, body) =>
      body?.sales_invoice && "due_date" in body.sales_invoice
        ? Response.json(
            [
              {
                $severity: "error",
                $dataCode: "InvalidRequest",
                $message:
                  "The request contained parameters that are restricted for Start in United Kingdom [due_date]",
                $source: "",
              },
            ],
            { status: 422 },
          )
        : Response.json({ id: "inv-ext-1" }),
    );
    const id = await sageProvider.createInvoice(conn, {
      ourInvoiceId: "6a7b8c9d-1111-2222-3333-abcdefabcdef",
      contactExternalId: "c-1",
      issuedAt: "2026-12-01T10:00:00Z",
      dueAt: "2026-12-31T10:00:00Z",
      lines: [line],
    } as unknown as Parameters<typeof sageProvider.createInvoice>[1]);
    expect(id).toBe("inv-ext-1");
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1].body?.sales_invoice).not.toHaveProperty("due_date");
    expect(posts[1].body?.sales_invoice.date).toBe("2026-12-01");
  });

  it("does not retry other invoice validation errors", async () => {
    const calls = mockSage(() =>
      Response.json(
        [{ $message: "Contact not found", $dataCode: "RecordNotFound" }],
        { status: 422 },
      ),
    );
    await expect(
      sageProvider.createInvoice(conn, {
        ourInvoiceId: "6a7b8c9d-1111-2222-3333-abcdefabcdef",
        contactExternalId: "c-1",
        issuedAt: "2026-12-01T10:00:00Z",
        dueAt: "2026-12-31T10:00:00Z",
        lines: [line],
      } as unknown as Parameters<typeof sageProvider.createInvoice>[1]),
    ).rejects.toThrow("Contact not found");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("links a credit note to its original invoice when known", async () => {
    const calls = mockSage(() => Response.json({ id: "cn-ext-1" }));
    await sageProvider.createCreditNote(conn, {
      ourCreditNoteId: "6a7b8c9d-1111-2222-3333-abcdefabcdef",
      referenceTag: "AIG-CN-x",
      creditNumber: "CN-0001",
      contactExternalId: "c-1",
      originalInvoiceExternalId: "inv-ext-1",
      lines: [line],
    });
    const post = calls.find((c) => c.method === "POST");
    expect(post?.body?.sales_credit_note.invoice_id).toBe("inv-ext-1");

    calls.length = 0;
    await sageProvider.createCreditNote(conn, {
      ourCreditNoteId: "6a7b8c9d-1111-2222-3333-abcdefabcdef",
      referenceTag: "AIG-CN-x",
      creditNumber: "CN-0001",
      contactExternalId: "c-1",
      lines: [line],
    });
    expect(
      calls.find((c) => c.method === "POST")?.body?.sales_credit_note,
    ).not.toHaveProperty("invoice_id");
  });

  it("adds a placeholder address when Sage says the invoice needs one", async () => {
    const calls = mockSage((_path, body) =>
      body?.sales_invoice && !("main_address" in body.sales_invoice)
        ? Response.json(
            [
              {
                $message: "Invoice Address is required.",
                $dataCode: "RecordInvalid",
                $source: "base",
              },
            ],
            { status: 422 },
          )
        : Response.json({ id: "inv-ext-2" }),
    );
    const id = await sageProvider.createInvoice(conn, {
      ourInvoiceId: "6a7b8c9d-1111-2222-3333-abcdefabcdef",
      contactExternalId: "c-1",
      issuedAt: "2026-12-01T10:00:00Z",
      dueAt: "2026-12-31T10:00:00Z",
      lines: [line],
    } as unknown as Parameters<typeof sageProvider.createInvoice>[1]);
    expect(id).toBe("inv-ext-2");
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1].body?.sales_invoice.main_address).toEqual({
      address_line_1: SAGE_ADDRESS_PLACEHOLDER,
    });
    expect(posts[1].body?.sales_invoice.due_date).toBe("2026-12-31");
  });

  it("voids an invoice with a void_reason", async () => {
    const calls = mockSage(() => new Response(null, { status: 204 }));
    await sageProvider.voidInvoice(conn, "inv-ext-1");
    const del = calls.find((c) => c.method === "DELETE");
    expect(del?.url).toContain("/sales_invoices/inv-ext-1?void_reason=");
  });

  it("strips a restricted field from every credit-note line", async () => {
    const calls = mockSage((_path, body) => {
      const lines = body?.sales_credit_note.credit_note_lines as Record<string, unknown>[];
      return lines.some((l) => "quantity" in l)
        ? Response.json(
            [{ $message: "The request contained parameters that are restricted for Start in United Kingdom [credit_note_lines:quantity]", $dataCode: "InvalidRequest" }],
            { status: 422 },
          )
        : Response.json({ id: "cn-ext-2" });
    });
    const id = await sageProvider.createCreditNote(conn, {
      ourCreditNoteId: "6a7b8c9d-1111-2222-3333-abcdefabcdef",
      referenceTag: "AIG-CN-x",
      creditNumber: "CN-0001",
      contactExternalId: "c-1",
      originalInvoiceExternalId: "inv-ext-1",
      lines: [line, { ...line, description: "Parts" }],
    });
    expect(id).toBe("cn-ext-2");
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    const lines = posts[1].body?.sales_credit_note.credit_note_lines as Record<string, unknown>[];
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l).not.toHaveProperty("quantity");
      expect(l.unit_price).toBe(100);
    }
  });
});
