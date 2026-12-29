import { describe, expect, it } from "vitest";
import { customerInvoiceStatus } from "./customer-invoice-status";

const inv = (status: string, total: number, amount_paid = 0, due_at = "2999-01-01") => {
  const { label, amount } = customerInvoiceStatus({ status, total, amount_paid, due_at });
  return [label, amount];
};

describe("customerInvoiceStatus", () => {
  it("shows what is left to pay, in the customer's words", () => {
    expect(inv("sent", 100)).toEqual(["To pay", 100]);
    expect(inv("sent", 100, 40)).toEqual(["Part paid", 60]);
    expect(inv("sent", 100, 40, "2020-01-01")).toEqual(["Overdue", 60]);
    // Fully paid but not yet marked: never "overdue, £0".
    expect(inv("sent", 100, 100, "2020-01-01")).toEqual(["Paid", 100]);
  });

  it("shows the full total once settled", () => {
    expect(inv("paid", 100, 100)).toEqual(["Paid", 100]);
    expect(inv("part_refunded", 100, 80)).toEqual(["Part refunded", 100]);
  });
});
