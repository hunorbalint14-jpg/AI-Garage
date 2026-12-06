import { describe, it, expect } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { checkQuoteLineRefs } from "./quote-line-refs";

// AI Scan alert #57: quote lines carried client-supplied product and eVHC
// finding ids that were stored unchecked, then read back with the service-role
// client when the quote was approved (cost price) or declined (deferred work).

const db = () =>
  createTableFake({
    products: [
      { id: "p_own", location_id: "loc_1" },
      { id: "p_sibling", location_id: "loc_2" },
      { id: "p_foreign", location_id: "loc_other_org" },
    ],
    inspections: [
      { id: "insp_own", job_id: "job_1", location_id: "loc_1" },
      { id: "insp_other_job", job_id: "job_2", location_id: "loc_1" },
      { id: "insp_foreign", job_id: "job_9", location_id: "loc_other_org" },
    ],
    inspection_items: [
      { id: "ii_own", inspection_id: "insp_own" },
      { id: "ii_other_job", inspection_id: "insp_other_job" },
      { id: "ii_foreign", inspection_id: "insp_foreign" },
    ],
  }).admin as never;

const scope = { locationId: "loc_1", jobId: "job_1" };

describe("checkQuoteLineRefs", () => {
  it("accepts lines with no links, or links to the branch's own rows", async () => {
    expect(await checkQuoteLineRefs(db(), [{}, { product_id: null }], scope)).toBeNull();
    expect(
      await checkQuoteLineRefs(db(), [{ product_id: "p_own", inspection_item_id: "ii_own" }, { product_id: "p_own" }], scope),
    ).toBeNull();
  });

  it("refuses a product from another branch or another garage", async () => {
    expect(await checkQuoteLineRefs(db(), [{ product_id: "p_sibling" }], scope)).toMatch(/isn't in this branch's catalogue/);
    expect(await checkQuoteLineRefs(db(), [{ product_id: "p_own" }, { product_id: "p_foreign" }], scope)).toMatch(
      /isn't in this branch's catalogue/,
    );
    expect(await checkQuoteLineRefs(db(), [{ product_id: "p_missing" }], scope)).toMatch(/isn't in this branch's catalogue/);
  });

  it("refuses a finding from another job, at this branch or another garage", async () => {
    expect(await checkQuoteLineRefs(db(), [{ inspection_item_id: "ii_other_job" }], scope)).toMatch(/belongs to another job/);
    expect(await checkQuoteLineRefs(db(), [{ inspection_item_id: "ii_foreign" }], scope)).toMatch(/belongs to another job/);
  });

  it("refuses a finding that doesn't exist", async () => {
    expect(await checkQuoteLineRefs(db(), [{ inspection_item_id: "ii_missing" }], scope)).toMatch(/no longer exists/);
  });

  it("refuses findings on a quote with no job", async () => {
    expect(await checkQuoteLineRefs(db(), [{ inspection_item_id: "ii_own" }], { locationId: "loc_1" })).toMatch(
      /only be quoted on their own job/,
    );
  });

  it("fails closed when the lookup errors", async () => {
    const failing = createTableFake({}, { failOn: "products" }).admin as never;
    expect(await checkQuoteLineRefs(failing, [{ product_id: "p_own" }], scope)).toMatch(/Couldn't check/);
  });
});
