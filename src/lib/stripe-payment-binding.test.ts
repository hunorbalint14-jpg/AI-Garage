import { describe, it, expect, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { checkPaymentBinding, loadPaymentTarget, paymentIsBound } from "./stripe-payment-binding";

// AI Scan alert #47: a signed Stripe event proves Stripe sent it, not that the
// payment went to the garage owning the invoice / booking / quote its metadata
// names.

const VICTIM_ACCT = "acct_victim";
const ATTACKER_ACCT = "acct_attacker";

function fixture() {
  // The fake does not resolve embeds, so locations carry the embedded
  // organization the real query selects.
  return createTableFake({
    organizations: [
      { id: "org_v", stripe_account_id: VICTIM_ACCT },
      { id: "org_unconnected", stripe_account_id: null },
    ],
    locations: [
      { id: "loc_v", organization: { stripe_account_id: VICTIM_ACCT } },
      { id: "loc_unconnected", organization: { stripe_account_id: null } },
    ],
    invoices: [
      { id: "inv_v", location_id: "loc_v", total: 120.5 },
      { id: "inv_part", location_id: "loc_v", total: 500, amount_paid: 200 },
      { id: "inv_unconnected", location_id: "loc_unconnected", total: 10 },
    ],
    bookings: [{ id: "bk_v", location_id: "loc_v" }],
    quotes: [{ id: "q_v", location_id: "loc_v" }],
  });
}

describe("checkPaymentBinding", () => {
  const target = { stripeAccountId: VICTIM_ACCT, duePence: 12050 };

  it("accepts a payment from the owning garage's account that covers the total", () => {
    expect(checkPaymentBinding({ eventAccount: VICTIM_ACCT, target, paidPence: 12050 })).toEqual({ ok: true });
    expect(checkPaymentBinding({ eventAccount: VICTIM_ACCT, target, paidPence: 13000 })).toEqual({ ok: true });
  });

  it("rejects a payment made on another garage's account", () => {
    expect(checkPaymentBinding({ eventAccount: ATTACKER_ACCT, target, paidPence: 12050 })).toEqual({
      ok: false,
      reason: "wrong-account",
    });
  });

  it("rejects a platform-account event (no event.account)", () => {
    expect(checkPaymentBinding({ eventAccount: undefined, target, paidPence: 12050 })).toEqual({
      ok: false,
      reason: "wrong-account",
    });
    expect(checkPaymentBinding({ eventAccount: null, target, paidPence: 12050 })).toEqual({
      ok: false,
      reason: "wrong-account",
    });
  });

  it("rejects when the owning garage has no connected account", () => {
    expect(
      checkPaymentBinding({ eventAccount: ATTACKER_ACCT, target: { stripeAccountId: null, duePence: null }, paidPence: 1 }),
    ).toEqual({ ok: false, reason: "wrong-account" });
  });

  it("rejects an invoice payment smaller than the total", () => {
    expect(checkPaymentBinding({ eventAccount: VICTIM_ACCT, target, paidPence: 12049 })).toEqual({
      ok: false,
      reason: "underpaid",
    });
    expect(checkPaymentBinding({ eventAccount: VICTIM_ACCT, target, paidPence: null })).toEqual({
      ok: false,
      reason: "underpaid",
    });
  });

  it("rejects when the invoice total is not a number", () => {
    expect(
      checkPaymentBinding({ eventAccount: VICTIM_ACCT, target: { stripeAccountId: VICTIM_ACCT, duePence: NaN }, paidPence: 5 }),
    ).toEqual({ ok: false, reason: "underpaid" });
  });

  it("skips the amount check when no amount is due (bookings, quotes)", () => {
    expect(
      checkPaymentBinding({ eventAccount: VICTIM_ACCT, target: { stripeAccountId: VICTIM_ACCT, duePence: null }, paidPence: 1 }),
    ).toEqual({ ok: true });
  });

  it("rejects a record that does not exist", () => {
    expect(checkPaymentBinding({ eventAccount: VICTIM_ACCT, target: null, paidPence: 1 })).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

describe("loadPaymentTarget", () => {
  it("resolves an invoice to its garage's account and total in pence", async () => {
    const db = fixture();
    await expect(loadPaymentTarget(db.admin as never, "invoice", "inv_v")).resolves.toEqual({
      stripeAccountId: VICTIM_ACCT,
      duePence: 12050,
    });
  });

  it("asks only for what is still owed on a part-paid invoice", async () => {
    await expect(loadPaymentTarget(fixture().admin as never, "invoice", "inv_part")).resolves.toMatchObject({
      duePence: 30000,
    });
  });

  it("resolves bookings, quotes, locations and organisations by account only", async () => {
    const db = fixture();
    const byAccount = { stripeAccountId: VICTIM_ACCT, duePence: null };
    await expect(loadPaymentTarget(db.admin as never, "booking", "bk_v")).resolves.toEqual(byAccount);
    await expect(loadPaymentTarget(db.admin as never, "quote", "q_v")).resolves.toEqual(byAccount);
    await expect(loadPaymentTarget(db.admin as never, "location", "loc_v")).resolves.toEqual(byAccount);
    await expect(loadPaymentTarget(db.admin as never, "organization", "org_v")).resolves.toEqual(byAccount);
  });

  it("returns null for an unknown id", async () => {
    const db = fixture();
    await expect(loadPaymentTarget(db.admin as never, "invoice", "nope")).resolves.toBeNull();
    await expect(loadPaymentTarget(db.admin as never, "organization", "nope")).resolves.toBeNull();
  });

  it("throws on a database error so Stripe retries instead of dropping the payment", async () => {
    const db = createTableFake({}, { failOn: "invoices" });
    await expect(loadPaymentTarget(db.admin as never, "invoice", "inv_v")).rejects.toThrow(/invoice lookup failed/);
  });
});

describe("paymentIsBound", () => {
  const base = { eventId: "evt_1", eventType: "payment_intent.succeeded" };

  it("refuses another garage's account paying the victim's invoice, and logs why", async () => {
    const db = fixture();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const ok = await paymentIsBound(db.admin as never, {
      ...base,
      eventAccount: ATTACKER_ACCT,
      kind: "invoice",
      id: "inv_v",
      paidPence: 12050,
    });
    expect(ok).toBe(false);
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining("payment not applied"),
      expect.objectContaining({ id: "inv_v", reason: "wrong-account", eventAccount: ATTACKER_ACCT }),
    );
    err.mockRestore();
  });

  it("accepts the owning garage's full payment", async () => {
    const db = fixture();
    await expect(
      paymentIsBound(db.admin as never, { ...base, eventAccount: VICTIM_ACCT, kind: "invoice", id: "inv_v", paidPence: 12050 }),
    ).resolves.toBe(true);
  });

  it("refuses a payment naming an invoice whose garage never connected Stripe", async () => {
    const db = fixture();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      paymentIsBound(db.admin as never, {
        ...base,
        eventAccount: ATTACKER_ACCT,
        kind: "invoice",
        id: "inv_unconnected",
        paidPence: 1000,
      }),
    ).resolves.toBe(false);
    err.mockRestore();
  });
});
