// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/staff" }));

import { ConfirmProvider, useConfirm } from "./confirm-provider";

afterEach(cleanup);

it("asks for the text before it confirms, and hands it over", async () => {
  const done = vi.fn();
  function Page() {
    const confirm = useConfirm();
    return (
      <button
        onClick={async () => {
          let reason = "";
          const ok = await confirm({ title: "Erase?", input: { label: "Reason", onChange: (v) => (reason = v) } });
          done(ok, reason);
        }}
      >
        Open
      </button>
    );
  }
  render(<ConfirmProvider><Page /></ConfirmProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  const box = await screen.findByLabelText<HTMLInputElement>("Reason");
  fireEvent.change(box, { target: { value: "   " } });
  expect(box.checkValidity()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(done).not.toHaveBeenCalled();
  fireEvent.change(box, { target: { value: "They asked" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith(true, "They asked"));
});
