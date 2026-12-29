// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { latestRelease } from "@/lib/release-notes";

vi.mock("@/components/nav-progress", () => ({ TrackedLink: "a" }));

import { WhatsNewPopup } from "./whats-new-popup";

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true;
  });
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    fireEvent(this, new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("opens as a modal once, and stays closed after it is dismissed", () => {
  const { unmount } = render(<WhatsNewPopup />);
  act(() => vi.advanceTimersByTime(1200));
  expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "Got it" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(localStorage.getItem("whats-new-seen")).toBe(latestRelease().version);

  unmount();
  render(<WhatsNewPopup />);
  act(() => vi.advanceTimersByTime(1200));
  expect(screen.queryByRole("dialog")).toBeNull();
});
