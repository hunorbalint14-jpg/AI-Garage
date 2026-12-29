// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/staff/sign-out-button", () => ({ SignOutButton: () => null }));
vi.mock("@/app/staff/notifications/actions", () => ({ markNotificationRead: vi.fn(), markAllNotificationsRead: vi.fn() }));

import { NotificationsBell } from "./notifications-bell";
import { UserMenu } from "./user-menu";

afterEach(cleanup);

it("bell: says how many are unread, and Escape closes it and returns to the button", async () => {
  render(<NotificationsBell unreadCount={3} recent={[]} />);
  const bell = screen.getByRole("button", { name: "Notifications, 3 unread" });
  await userEvent.click(bell);
  await userEvent.tab();
  expect(document.activeElement?.textContent).toBe("Mark all read");
  await userEvent.keyboard("{Escape}");
  expect(bell.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(bell);
});

it("account menu: Tab goes into it, and Escape returns to the button", async () => {
  render(<UserMenu initials="OO" name="Olivia Owner" email={null} brandColor="#dc2626" />);
  const button = screen.getByRole("button", { name: "Account menu" });
  await userEvent.click(button);
  await userEvent.tab();
  expect(document.activeElement?.textContent).toContain("Profile");
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByText("Olivia Owner")).toBeNull();
  expect(document.activeElement).toBe(button);
});
