// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConfirmProvider } from "./confirm-provider";
import { OutOfDatePage } from "./out-of-date-page";

const realFetch = window.fetch;
const server = vi.fn();
const reload = vi.fn();
const outOfDate = () => new Response("", { status: 409, headers: { "x-nextjs-action-not-found": "1" } });

beforeEach(() => {
  vi.clearAllMocks();
  window.fetch = server;
  render(
    <ConfirmProvider>
      <OutOfDatePage reload={reload} />
    </ConfirmProvider>,
  );
});
afterEach(() => {
  cleanup();
  window.fetch = realFetch;
});

describe("OutOfDatePage", () => {
  it("asks for a refresh when the server no longer knows the action", async () => {
    server.mockResolvedValue(outOfDate());
    await act(async () => void (await window.fetch("/login", { method: "POST" })));
    expect(screen.getByText("This page is out of date")).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(screen.getByText("Refresh")));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("asks again after Not now", async () => {
    server.mockImplementation(async () => outOfDate());
    await act(async () => void (await window.fetch("/login")));
    await act(async () => void fireEvent.click(screen.getByText("Not now")));
    expect(reload).not.toHaveBeenCalled();
    await act(async () => void (await window.fetch("/login")));
    await act(async () => void fireEvent.click(screen.getByText("Refresh")));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("passes every other response and failure through untouched", async () => {
    const conflict = new Response("no", { status: 409 });
    server.mockResolvedValueOnce(conflict).mockRejectedValueOnce(new Error("offline"));
    expect(await window.fetch("/a")).toBe(conflict);
    await expect(window.fetch("/b")).rejects.toThrow("offline");
    expect(screen.queryByText("This page is out of date")).toBeNull();
  });
});
