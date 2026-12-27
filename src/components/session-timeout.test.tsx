// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { SessionTimeout } from "./session-timeout";

vi.mock("next/navigation", () => ({ usePathname: () => "/staff" }));

const MIN = 60_000;
const setExpiry = (ms: number) => (document.cookie = `ai_session_expires_at=${ms}; path=/`);
const reload = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  reload.mockClear();
});
afterEach(() => {
  cleanup();
  document.cookie = "ai_session_expires_at=; path=/; max-age=0";
  vi.useRealTimers();
});

describe("SessionTimeout", () => {
  it("reloads at the limit, not before", () => {
    setExpiry(Date.now() + 10 * MIN);
    render(<SessionTimeout reload={reload} />);
    vi.advanceTimersByTime(9 * MIN);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(MIN);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits longer when another tab signed in again", () => {
    setExpiry(Date.now() + 10 * MIN);
    render(<SessionTimeout reload={reload} />);
    setExpiry(Date.now() + 60 * MIN);
    vi.advanceTimersByTime(59 * MIN);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(MIN);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("catches up when a sleeping laptop wakes", () => {
    setExpiry(Date.now() + 10 * MIN);
    render(<SessionTimeout reload={reload} />);
    vi.setSystemTime(Date.now() + 60 * MIN); // time passes, timers don't run
    document.dispatchEvent(new Event("visibilitychange"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing when signed out or already past the limit on arrival", () => {
    render(<SessionTimeout reload={reload} />);
    cleanup();
    setExpiry(Date.now() - MIN);
    render(<SessionTimeout reload={reload} />);
    vi.advanceTimersByTime(24 * 60 * MIN);
    expect(reload).not.toHaveBeenCalled();
  });
});
