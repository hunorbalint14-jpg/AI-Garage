import { test, expect } from "@playwright/test";
import { latestRelease } from "../../src/lib/release-notes";
import { STAFF_STATE } from "./helpers";

test.use({ storageState: STAFF_STATE });

test("sending a support ticket updates the ticket count straight away", async ({ page }) => {
  await page.addInitScript((v) => localStorage.setItem("whats-new-seen", v), latestRelease().version);
  await page.goto("/staff");
  await page.getByRole("button", { name: "Support", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Support" });
  const count = panel.getByRole("button", { name: /^TICKETS · \d+$/ });
  const before = Number((await count.innerText()).match(/\d+/)![0]);

  await panel.getByPlaceholder("Ask anything about AI Garage…").fill("How do I add a bay?");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await panel.getByRole("button", { name: /raise a ticket/ }).click();
  await panel.getByRole("button", { name: "Send to AI Garage" }).click();

  await expect(panel.getByText("Ticket sent")).toBeVisible();
  await expect(count).toHaveText(`TICKETS · ${before + 1}`);
  await expect(panel.getByText("Ticket sent")).toBeVisible();
});
