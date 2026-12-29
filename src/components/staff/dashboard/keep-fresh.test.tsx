// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const { router } = vi.hoisted(() => ({ router: { refresh: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { KeepFresh } from "./keep-fresh";

const MIN = 60_000;
const health = vi.fn();
let hidden = false;
let page = 0;
const show = () => render(<KeepFresh loadedAt={`page ${++page}`} />);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", health.mockResolvedValue({ ok: true }));
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  hidden = false;
  router.refresh.mockClear();
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("refreshes after five minutes, then again five minutes after the new copy arrives", async () => {
  const { rerender } = show();
  await vi.advanceTimersByTimeAsync(4.5 * MIN);
  expect(router.refresh).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(0.5 * MIN);
  expect(router.refresh).toHaveBeenCalledTimes(1);
  rerender(<KeepFresh loadedAt={`page ${++page}`} />);
  await vi.advanceTimersByTimeAsync(4.5 * MIN);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

it("waits while the tab is hidden, then catches up on return", async () => {
  hidden = true;
  show();
  await vi.advanceTimersByTimeAsync(60 * MIN);
  expect(router.refresh).not.toHaveBeenCalled();
  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

it("refreshes an old copy brought back by the Back button", async () => {
  show();
  cleanup();
  await vi.advanceTimersByTimeAsync(60 * MIN);
  const dashboard = page;
  show(); // Bookings, which keeps itself fresh too
  cleanup();
  render(<KeepFresh loadedAt={`page ${dashboard}`} />);
  await vi.advanceTimersByTimeAsync(0.5 * MIN);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

it("keeps the page when the server can't be reached, and tries again", async () => {
  health.mockRejectedValue(new TypeError("Failed to fetch"));
  show();
  await vi.advanceTimersByTimeAsync(20 * MIN);
  expect(router.refresh).not.toHaveBeenCalled();
  health.mockResolvedValue({ ok: true });
  await vi.advanceTimersByTimeAsync(0.5 * MIN);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});

it("doesn't interrupt someone typing or answering a question", async () => {
  show();
  const box = document.body.appendChild(document.createElement("textarea"));
  box.focus();
  await vi.advanceTimersByTimeAsync(20 * MIN);
  box.blur();
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("role", "alertdialog");
  await vi.advanceTimersByTimeAsync(20 * MIN);
  expect(router.refresh).not.toHaveBeenCalled();
  dialog.remove();
  await vi.advanceTimersByTimeAsync(0.5 * MIN);
  expect(router.refresh).toHaveBeenCalledTimes(1);
});
