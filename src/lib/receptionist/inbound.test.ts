import { beforeEach, expect, it, vi } from "vitest";
import type { RoutedLocation } from "./inbound";

const rows = vi.hoisted(() => ({ active: null as unknown, handed_off: null as unknown, inserted: 0 }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      let status: "active" | "handed_off" = "active";
      const q: Record<string, unknown> = {};
      for (const m of ["select", "gte", "order", "limit"]) q[m] = () => q;
      q.eq = (col: string, v: string) => {
        if (col === "status") status = v as typeof status;
        return q;
      };
      q.maybeSingle = async () => ({ data: rows[status] });
      q.insert = () => {
        rows.inserted++;
        return q;
      };
      q.single = async () => ({ data: { id: "new", status: "active", messages: [] }, error: null });
      return q;
    },
  }),
}));
vi.mock("@/lib/ai-allowance", () => ({ receptionistPaused: vi.fn(), drawTopup: vi.fn() }));
vi.mock("./tools", () => ({ executeReceptionistTool: vi.fn() }));

const { drawTopup, receptionistPaused } = await import("@/lib/ai-allowance");
const { executeReceptionistTool } = await import("./tools");
const { loadOrCreateConversation } = await import("./inbound");

const load = () =>
  loadOrCreateConversation({
    routed: { locationId: "l1", organizationId: "o1" } as RoutedLocation,
    customerPhone: "+447700900000",
    channel: "sms",
    source: "inbound_message",
  });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(rows, { active: null, handed_off: null, inserted: 0 });
});

it("starts an AI thread while conversations are left", async () => {
  vi.mocked(receptionistPaused).mockResolvedValue(false);
  expect(await load()).toMatchObject({ id: "new", status: "active" });
  expect(executeReceptionistTool).not.toHaveBeenCalled();
  expect(drawTopup).toHaveBeenCalledWith("o1", "receptionist", 1);
});

it("lets a thread that already started finish over the limit", async () => {
  vi.mocked(receptionistPaused).mockResolvedValue(true);
  rows.active = { id: "a", status: "active", messages: [] };
  expect(await load()).toMatchObject({ id: "a", status: "active" });
});

it("hands a new thread to staff over the limit, once", async () => {
  vi.mocked(receptionistPaused).mockResolvedValue(true);
  expect(await load()).toMatchObject({ id: "new", status: "handed_off" });
  expect(executeReceptionistTool).toHaveBeenCalledOnce();
  expect(drawTopup).not.toHaveBeenCalled();

  rows.handed_off = { id: "new", status: "handed_off", messages: [{}] };
  expect(await load()).toMatchObject({ id: "new", status: "handed_off" });
  expect(rows.inserted).toBe(1);
  expect(executeReceptionistTool).toHaveBeenCalledOnce();
});
