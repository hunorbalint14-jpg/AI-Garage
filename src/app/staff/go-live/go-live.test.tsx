// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("./actions", () => ({ saveFirstRunPolicy: vi.fn().mockResolvedValue({ success: true }), goLive: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/confirm-provider", () => ({ useConfirm: () => vi.fn() }));

import { FirstRunForm, UnsavedLimits } from "./first-run-form";
import { GoLiveButton } from "./go-live-button";

afterEach(cleanup);

it("doesn't go live while a new first-day limit isn't saved", async () => {
  render(
    <UnsavedLimits>
      <FirstRunForm cap={25} chasePreliveDebt={false} preliveDebtCount={0} canEdit />
      <GoLiveButton locationName="Main" pending={40} firstDayCap={25} canGoLive />
    </UnsavedLimits>,
  );
  const goLive = screen.getByRole("button", { name: "Go live" }) as HTMLButtonElement;
  expect(goLive.disabled).toBe(false);
  fireEvent.change(screen.getByLabelText("Messages on your first day"), { target: { value: "10" } });
  expect(goLive.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(goLive.disabled).toBe(false));
});
