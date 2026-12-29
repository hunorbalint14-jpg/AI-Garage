import { expect, it } from "vitest";
import { channelWords } from "./quote-service-shared";

it("says how a message went in plain words", () => {
  expect(channelWords(["email"])).toBe("email");
  expect(channelWords(["email", "sms", "whatsapp"])).toBe("email, text and WhatsApp");
});
