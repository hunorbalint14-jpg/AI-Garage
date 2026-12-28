import { describe, it, expect } from "vitest";
import { reminderChannels } from "./preferred-channel";

const all = ["email", "sms", "whatsapp"];
const contact = { email: "a@b.co", phone: "07700900000" };

describe("reminderChannels", () => {
  it("uses every channel when the customer has no preference", () => {
    expect(reminderChannels(contact, all)).toEqual({ channels: ["email", "whatsapp", "sms"], onlyOne: false });
  });
  it("puts the preferred channel first and asks for one message", () => {
    expect(reminderChannels({ ...contact, preferred_channel: "sms" }, all)).toEqual({
      channels: ["sms", "email", "whatsapp"],
      onlyOne: true,
    });
  });
  it("falls back when the preferred channel is off or has no contact detail", () => {
    expect(reminderChannels({ ...contact, preferred_channel: "whatsapp" }, ["email", "sms"]).channels).toEqual(["email", "sms"]);
    expect(reminderChannels({ email: "a@b.co", phone: null, preferred_channel: "sms" }, all).channels).toEqual(["email"]);
  });
});
