import { redirect } from "next/navigation";
import { expect, it, vi } from "vitest";
import { CONNECTION_LOST, trySave } from "./try-save";

it("passes the action's own answer through", async () => {
  expect(await trySave(async () => ({ error: "Item not found." }))).toEqual({ error: "Item not found." });
});

it("turns a dropped connection into a message", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await trySave(async () => { throw new TypeError("Failed to fetch"); })).toEqual({ error: CONNECTION_LOST });
});

it("lets a redirect through", async () => {
  await expect(trySave(async () => redirect("/staff"))).rejects.toThrow("NEXT_REDIRECT");
});
