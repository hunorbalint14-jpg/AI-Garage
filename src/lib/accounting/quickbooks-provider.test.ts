import { afterEach, describe, expect, it, vi } from "vitest";
import {
  creditNoteDocNumber,
  docNumber,
  fetchQuickBooksCompanyName,
  isQuickBooksRealmId,
  qboQuoteValue,
} from "./quickbooks-provider";
import type { CreditNotePayload } from "./types";

describe("qboQuoteValue", () => {
  it("wraps in single quotes and escapes internal quotes", () => {
    expect(qboQuoteValue("O'Brien Motors")).toBe("'O\\'Brien Motors'");
    expect(qboQuoteValue("plain")).toBe("'plain'");
    expect(qboQuoteValue("back\\slash")).toBe("'back\\\\slash'");
  });
});

describe("docNumber", () => {
  it("caps at QBO's 21-character limit", () => {
    expect(docNumber("AIG-INV-0012")).toBe("AIG-INV-0012");
    expect(docNumber("AIG-BRANCH-LONG-INV-000123")).toHaveLength(21);
  });
});

describe("creditNoteDocNumber", () => {
  const base: CreditNotePayload = {
    ourCreditNoteId: "6a7b8c9d-1111-2222-3333-abcdefabcdef",
    referenceTag: "AIG-CN-6a7b8c9d-1111-2222-3333-abcdefabcdef",
    creditNumber: null,
    contactExternalId: "42",
    lines: [{ description: "Refund", quantity: 1, unitAmount: 10, taxTreatment: "standard" }],
  };

  it("uses the credit number when present", () => {
    expect(creditNoteDocNumber({ ...base, creditNumber: "CN-0007" })).toBe("AIG-CN-0007");
  });

  it("derives a deterministic 21-char-safe number from the uuid otherwise", () => {
    const a = creditNoteDocNumber(base);
    const b = creditNoteDocNumber(base);
    expect(a).toBe(b);
    expect(a.length).toBeLessThanOrEqual(21);
    expect(a.startsWith("AIG-CN-")).toBe(true);
  });
});

// CodeQL alert #50: the realm id from the OAuth callback went into the API URL
// as-is, so "123/../../x?y" could rewrite a request carrying the access token.
describe("QuickBooks realm id", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("accepts numeric ids only", () => {
    expect(isQuickBooksRealmId("9130356424651756")).toBe(true);
    for (const bad of ["", "12a", "123/../../v3/company/999", "123?x=1", "123#f", " 123", null, undefined]) {
      expect(isQuickBooksRealmId(bad)).toBe(false);
    }
  });

  it("never sends a request for a non-numeric realm id", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(await fetchQuickBooksCompanyName("tok", "123/../../v3/company/999")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("builds the company URL from a valid id", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ CompanyInfo: { CompanyName: "Smith Motors" } })));
    vi.stubGlobal("fetch", fetchSpy);
    expect(await fetchQuickBooksCompanyName("tok", "4620816365")).toBe("Smith Motors");
    const [url] = fetchSpy.mock.calls[0] as unknown as [string];
    expect(new URL(url).pathname).toBe("/v3/company/4620816365/companyinfo/4620816365");
  });
});
