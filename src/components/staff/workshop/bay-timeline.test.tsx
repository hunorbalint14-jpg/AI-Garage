// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConfirmProvider } from "@/components/confirm-provider";

const { push, moveBooking } = vi.hoisted(() => ({
  push: vi.fn(),
  moveBooking: vi.fn(async () => ({ ok: true })),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/staff", useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("@/app/staff/bookings/actions", () => ({ moveBooking }));

import { BayTimeline } from "./bay-timeline";

const at = "2026-07-06T10:00:00.000Z";

function show(startsAt = at) {
  return render(
    <ConfirmProvider>
      <BayTimeline
        interactive
        date={at}
        now={at}
        bays={[{ id: "bay1", name: "Bay 1", description: null }]}
        bookings={[
          {
            id: "b1",
            scheduledAt: startsAt,
            durationMinutes: 60,
            type: "mot",
            status: "scheduled",
            customerName: "Alex Example",
            registration: "AB12 CDE",
            bayId: "bay1",
          },
        ]}
      />
    </ConfirmProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  show();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const block = () => screen.getByRole("link");
const edge = () => block().querySelector(".cursor-ew-resize")!;

// jsdom has no PointerEvent, so set the fields the timeline reads.
function pointer(el: Element, type: string, pointerType: string, clientX: number) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX });
  Object.defineProperties(e, { pointerType: { value: pointerType }, pointerId: { value: 1 } });
  fireEvent(el, e);
}
async function drag(el: Element, pointerType: string, by: number) {
  await act(async () => {
    pointer(el, "pointerdown", pointerType, 100);
  });
  await act(async () => {
    pointer(el, "pointermove", pointerType, 100 + by);
  });
  await act(async () => {
    pointer(el, "pointerup", pointerType, 100 + by);
  });
}

describe("BayTimeline", () => {
  it("leaves bookings alone when a finger swipes across them", async () => {
    await drag(block(), "touch", 90);
    await drag(edge(), "touch", 45);
    expect(moveBooking).not.toHaveBeenCalled();
    expect(screen.queryByText("Move booking")).toBeNull();
  });

  it("saves a mouse resize once, without opening the booking", async () => {
    await drag(edge(), "mouse", 45);
    fireEvent.click(block());
    expect(moveBooking).toHaveBeenCalledTimes(1);
    expect(moveBooking).toHaveBeenCalledWith(expect.objectContaining({ bookingId: "b1", durationMinutes: 90 }));
    expect(push).not.toHaveBeenCalled();
  });

  it("announces the change in a status box that was already there", async () => {
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    await drag(edge(), "mouse", 45);
    expect(status.textContent).toBe("Duration → 90mUndo");
  });

  it("opens the booking on a tap or click", () => {
    fireEvent.click(block());
    expect(push).toHaveBeenCalledWith("/staff/bookings/b1");
  });

  it("says the status in the booking's name", () => {
    expect(block().getAttribute("aria-label")).toMatch(/AB12 CDE.*Alex Example, Scheduled$/);
  });
});

it.each([
  ["before opening", "2026-07-06T05:15:00.000Z", "06:00–19:00", "22.5px"],
  ["after closing", "2026-07-06T19:30:00.000Z", "07:00–21:00", "1215px"],
])("shows a booking %s at its own time", (_name, startsAt, range, left) => {
  cleanup();
  show(startsAt);
  expect(screen.getByText(/Day schedule/).textContent).toContain(range);
  expect(block().style.left).toBe(left);
});

it.each([
  ["a phone, where the now line is off the edge", 327, true],
  ["a laptop, where the next two hours are off the edge", 900, true],
  ["a desktop, where they already show", 1400, false],
])("scrolls to the current time only when needed: %s", (_name, width, scrolls) => {
  cleanup();
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(600);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(width);
  const { container } = show();
  expect(container.querySelector(".overflow-x-auto")!.scrollLeft > 0).toBe(scrolls);
});
