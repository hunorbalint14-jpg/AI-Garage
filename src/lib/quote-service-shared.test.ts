import { expect, it } from "vitest";
import { channelWords, findingNote } from "./quote-service-shared";

it("says how a message went in plain words", () => {
  expect(channelWords(["email"])).toBe("email");
  expect(channelWords(["email", "sms", "whatsapp"])).toBe("email, text and WhatsApp");
});

it("explains a health check line once, not twice on quotes that used the explanation as the line", () => {
  const finding = { customer_summary: "Your front discs are worn." };
  expect(findingNote({ description: "Replace front discs", finding })).toBe("Your front discs are worn.");
  expect(findingNote({ description: "Your front discs are worn.", finding })).toBeNull();
  expect(findingNote({ description: "Replace front discs", finding: null })).toBeNull();
});
