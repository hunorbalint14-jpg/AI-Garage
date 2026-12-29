// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { toggleServiceActive } = vi.hoisted(() => ({ toggleServiceActive: vi.fn() }));
vi.mock("./actions", () => ({ toggleServiceActive, upsertService: vi.fn(), deleteService: vi.fn() }));
vi.mock("@/components/confirm-provider", () => ({ useConfirm: () => vi.fn() }));

import { ServiceCard } from "./service-modal";

const service = {
  id: "s1", name: "Diagnostics", category: "repair", description: null, price: 59, duration_minutes: 60,
  vat_included: true, vat_treatment: "standard", pre_purchase: false, active: true,
};

afterEach(cleanup);

it("keeps a category that isn't in the list when editing", () => {
  render(<ServiceCard service={service} offerPrePurchase={false} vatRegistered />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect((screen.getByLabelText("Category") as HTMLSelectElement).value).toBe("repair");
});

it("says why switching a service off failed", async () => {
  toggleServiceActive.mockResolvedValue({ error: "Owner access required." });
  render(<ServiceCard service={service} offerPrePurchase={false} vatRegistered />);
  fireEvent.click(screen.getByRole("button", { name: /More actions/ }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Owner access required.");
});
