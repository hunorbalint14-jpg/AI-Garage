import { describe, it, expect } from "vitest";
import { bookingUpdatesForExistingCustomer, customerBelongsToUser, sameEmail } from "./customer-linking";

// AI Scan alert #42: an anonymous booking found the customer by typed email
// and filled an empty phone with the booker's number.
describe("bookingUpdatesForExistingCustomer", () => {
  const unlinked = { phone: null, user_id: null };

  it("an anonymous booker changes nothing on the record", () => {
    expect(bookingUpdatesForExistingCustomer(unlinked, { linkUserId: null, phone: "+447700900999" })).toEqual({});
  });

  it("a signed-in owner fills an empty phone and links the record", () => {
    expect(bookingUpdatesForExistingCustomer(unlinked, { linkUserId: "u_1", phone: "+447700900123" })).toEqual({
      phone: "+447700900123",
      user_id: "u_1",
    });
  });

  it("never overwrites an existing phone", () => {
    expect(
      bookingUpdatesForExistingCustomer({ phone: "+447700900001", user_id: "u_1" }, { linkUserId: "u_1", phone: "+447700900999" }),
    ).toEqual({});
  });

  it("a record linked to a different account is left alone", () => {
    expect(
      bookingUpdatesForExistingCustomer({ phone: null, user_id: "u_2" }, { linkUserId: "u_1", phone: "+447700900999" }),
    ).toEqual({});
  });
});

describe("sameEmail", () => {
  it("matches case- and whitespace-insensitively", () => {
    expect(sameEmail("Jo@Example.com", " jo@example.com ")).toBe(true);
  });

  it("never matches a different or missing address", () => {
    expect(sameEmail("jo@example.com", "victim@example.com")).toBe(false);
    expect(sameEmail(null, "jo@example.com")).toBe(false);
    expect(sameEmail("", "")).toBe(false);
    expect(sameEmail(undefined, undefined)).toBe(false);
  });
});

describe("customerBelongsToUser", () => {
  it("accepts an unlinked record or one linked to this user", () => {
    expect(customerBelongsToUser({ user_id: null }, "u_1")).toBe(true);
    expect(customerBelongsToUser({ user_id: "u_1" }, "u_1")).toBe(true);
  });

  it("rejects a record linked to a different account", () => {
    expect(customerBelongsToUser({ user_id: "u_2" }, "u_1")).toBe(false);
  });
});
