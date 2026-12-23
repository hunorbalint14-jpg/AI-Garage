import { describe, it, expect } from "vitest";
import { createSupabaseMock } from "@/test/helpers/supabase-mock";
import { removeReceptionistChats } from "./erasure";

const run = (admin: ReturnType<typeof createSupabaseMock>, phone: string | null) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  removeReceptionistChats(admin as any, { id: "c_1", organization_id: "o_1", phone });

describe("removeReceptionistChats", () => {
  it.each(["07700 900123", "+44 7700 900123", "+44 (0)7700-900123", "0044 7700 900123", "447700900123"])(
    "finds unlinked chats by the number Twilio stores (%s)",
    async (phone) => {
      const admin = createSupabaseMock({ data: [{ id: "x" }] });
      expect(await run(admin, phone)).toEqual({ removed: 2 });
      expect(admin._chain.eq).toHaveBeenCalledWith("customer_id", "c_1");
      expect(admin._chain.eq).toHaveBeenCalledWith("customer_phone", "+447700900123");
      expect(admin._chain.is).toHaveBeenCalledWith("customer_id", null);
      expect(admin._chain.delete).toHaveBeenCalledTimes(2); // alerts, then chats
    },
  );

  it("looks up by customer only when there is no number", async () => {
    const admin = createSupabaseMock({ data: [{ id: "x" }] });
    expect(await run(admin, null)).toEqual({ removed: 1 });
    expect(admin._chain.eq).not.toHaveBeenCalledWith("customer_phone", expect.anything());
  });

  it("reports a database error instead of claiming success", async () => {
    const admin = createSupabaseMock({ error: { message: "db down" } });
    expect(await run(admin, "07700 900123")).toEqual({ error: "db down" });
    expect(admin._chain.delete).not.toHaveBeenCalled();
  });
});
