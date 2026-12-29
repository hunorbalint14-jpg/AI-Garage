// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/staff/search-actions", () => ({
  globalSearch: vi.fn(async () => ({
    customers: [{ href: "/staff/customers/c1", title: "Nina Newman" }],
    vehicles: [],
    jobs: [],
    bookings: [],
    quotes: [],
    invoices: [],
  })),
}));

import { CommandPalette, openCommandPalette } from "./command-palette";

const input = () => screen.getByRole("combobox", { name: "Search" });
/** What a screen reader says is selected while focus stays in the input. */
const current = () => document.getElementById(input().getAttribute("aria-activedescendant")!)?.textContent;

beforeEach(async () => {
  push.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
  render(
    <>
      <button onClick={openCommandPalette}>Open</button>
      <CommandPalette />
    </>,
  );
  await userEvent.click(screen.getByText("Open"));
  await waitFor(() => expect(document.activeElement).toBe(input()));
});
afterEach(cleanup);

it("keeps Tab inside, closes on Escape from anywhere in it, and returns to the button", async () => {
  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close search" }));
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByText("Open")));
});

it("says which result the arrow keys are on, across groups, and Enter opens it", async () => {
  expect(current()).toBe("New booking");
  await userEvent.keyboard("{ArrowUp}{ArrowDown}");
  expect(current()).toBe("New job");
  await userEvent.type(input(), "new");
  await screen.findByRole("option", { name: /Nina Newman/ });
  expect(screen.getByRole("status").textContent).toBe("1 result");
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
  expect(current()).toBe("Nina Newman");
  expect(screen.getAllByRole("option", { selected: true })).toHaveLength(1);
  await userEvent.keyboard("{Enter}");
  expect(push).toHaveBeenCalledWith("/staff/customers/c1");
});

it("has nothing selected when nothing matches", async () => {
  const { globalSearch } = await import("@/app/staff/search-actions");
  vi.mocked(globalSearch).mockResolvedValueOnce({ customers: [], vehicles: [], jobs: [], bookings: [], quotes: [], invoices: [] });
  await userEvent.type(input(), "zz");
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("No matches for “zz”."));
  await act(async () => {});
  expect(input().getAttribute("aria-activedescendant")).toBeNull();
  expect(input().getAttribute("aria-expanded")).toBe("false");
});
