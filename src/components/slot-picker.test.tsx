// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { addDays } from "@/lib/slots";

const getWeek = vi.hoisted(() => vi.fn());
vi.mock("@/lib/slots-actions", () => ({ getAvailableSlotsWeek: getWeek }));
import { SlotPicker } from "./slot-picker";

afterEach(cleanup);

const picker = <SlotPicker locationId="l" durationMinutes={60} value={null} onChange={() => {}} theme="dark" primaryColor="#000000" />;
const week = (start: string, available: boolean) =>
  Array.from({ length: 7 }, (_, i) => ({
    date: addDays(start, i),
    open: true,
    slots: [{ time: "09:00", available: true }, { time: "09:30", available }],
  }));

it("offers another try when the times don't load", async () => {
  getWeek.mockRejectedValueOnce(new Error("offline"));
  getWeek.mockImplementation(async (_id: string, start: string) => week(start, true));
  render(picker);
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "09:30" })).toBeTruthy();
  expect(screen.queryByText(/already booked/)).toBeNull();
});

it("explains crossed-out times only when there are some, and names days in words", async () => {
  getWeek.mockResolvedValue(week("2099-12-29", false));
  render(<SlotPicker {...picker.props} value="2099-12-29T09:00" />);
  expect(await screen.findByRole("button", { name: "Tuesday 29 December" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "09:30, already booked" })).toBeTruthy();
  expect(screen.getByText("Crossed-out times are already booked.")).toBeTruthy();
});
