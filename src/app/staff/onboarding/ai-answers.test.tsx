// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { emptyAnswers } from "@/lib/ai-profile-shared";

const { loadAiAnswers } = vi.hoisted(() => ({ loadAiAnswers: vi.fn() }));
vi.mock("./actions", () => ({ loadAiAnswers, saveOnboarding: vi.fn() }));

import { AiAnswers } from "./ai-answers";

afterEach(cleanup);

it("can try again after a failed load, and asks before leaving with unsaved answers", async () => {
  loadAiAnswers.mockResolvedValueOnce({ error: "Couldn't load." });
  loadAiAnswers.mockResolvedValueOnce({ answers: emptyAnswers(), brief: null });
  render(<AiAnswers brandColor="#dc2626" visible />);
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

  const box = await screen.findByLabelText(/What do you NOT do/);
  const leave = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(leave()).toBe(false);
  fireEvent.change(box, { target: { value: "no HGV" } });
  expect(leave()).toBe(true);
});
