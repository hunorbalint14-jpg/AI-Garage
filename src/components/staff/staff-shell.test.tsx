// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/staff/bookings/b1",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/app/staff/sign-out-button", () => ({ SignOutButton: () => null }));
vi.mock("@/components/staff/location-switcher", () => ({ LocationSwitcher: () => null }));
vi.mock("@/components/staff/command-palette", () => ({ CommandPalette: () => null, openCommandPalette: vi.fn() }));
vi.mock("@/components/staff/whats-new-popup", () => ({ WhatsNewPopup: () => null }));

import { StaffShell } from "./staff-shell";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  render(
    <StaffShell
      brandColor="#dc2626"
      orgRole="owner"
      orgName="Smith Motors"
      orgInitials="SM"
      orgLogoUrl={null}
      userName="Olivia Owner"
      userEmail={null}
      userInitials="OO"
      locations={[{ id: "l1", slug: "main", name: "Smith Motors", live_at: null }]}
      currentLocationId="l1"
      role="owner"
    >
      <p>Page</p>
    </StaffShell>,
  );
});
afterEach(cleanup);

const menuButton = () => screen.getByRole("button", { name: /^Menu:/ });

it("opens the phone menu as a named dialog, and Escape closes it and returns to the button", async () => {
  menuButton().focus();
  fireEvent.click(menuButton());
  const menu = await screen.findByRole("dialog", { name: "Jump to…" });
  await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
  expect(within(menu).getByRole("link", { current: "page" }).textContent).toBe("Bookings");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(menuButton()));
});

it("names every menu and marks where you are in it", () => {
  for (const nav of screen.getAllByRole("navigation")) {
    expect(nav.getAttribute("aria-label")).toMatch(/^(Main menu|Work pages)$/);
    expect(nav.querySelectorAll("[aria-current]")).toHaveLength(1);
  }
});
