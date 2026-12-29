import { expect, it } from "vitest";
import { auditActionsIn, auditLabel, AUDIT_GROUPS } from "./audit-labels";

it("names an action in plain words, and shows an unknown one as it is", () => {
  expect(auditLabel("invoice.mark_paid")).toBe("Invoice marked as paid");
  expect(auditLabel("xero.disconnect")).toBe("Accounting software disconnected");
  expect(auditLabel("thing.unknown")).toBe("thing.unknown");
});

it("gives every group its actions, old names included", () => {
  for (const g of AUDIT_GROUPS) expect(auditActionsIn(g).length, g).toBeGreaterThan(0);
  expect(auditActionsIn("Money")).toEqual(expect.arrayContaining(["invoice.refund", "payment.recorded", "xero.disconnect"]));
});
